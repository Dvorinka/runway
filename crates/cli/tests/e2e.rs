//! End-to-end proof: a real local `runway serve` on a fresh scratch Postgres
//! database, driven through ONLY the CLI, ONLY stdio MCP (`runway mcp serve`)
//! and ONLY Streamable HTTP MCP for deploy -> watch -> roll back.
//!
//! Requires RUNWAY_TEST_DATABASE_URL (or TEST_DATABASE_URL) with permission
//! to create scratch databases, and a reachable local Docker daemon.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

fn base_db_url() -> String {
    std::env::var("RUNWAY_TEST_DATABASE_URL")
        .or_else(|_| std::env::var("TEST_DATABASE_URL"))
        .expect("set RUNWAY_TEST_DATABASE_URL to a disposable Postgres server")
}

fn scratch_url(base: &str, db: &str) -> String {
    let (before_q, query) = match base.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (base, None),
    };
    let prefix = before_q
        .rsplit_once('/')
        .map(|(p, _)| p)
        .unwrap_or(before_q);
    match query {
        Some(q) => format!("{prefix}/{db}?{q}"),
        None => format!("{prefix}/{db}"),
    }
}

fn binary() -> &'static str {
    env!("CARGO_BIN_EXE_runway")
}

fn scratch_root(tag: &str) -> PathBuf {
    // CI sets this to the job workspace path so nested Docker bind mounts
    // resolve on both self-hosted host runners and KERN job containers.
    let base = std::env::var("RUNWAY_TEST_WORK_ROOT")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
            PathBuf::from(home)
                .join(".cache")
                .join("runway-phase2-work")
        });
    let root = base.join(format!("e2e-{tag}"));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).expect("scratch dir");
    root
}

fn write_file(path: &Path, text: &str) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    std::fs::write(path, text).expect("write");
}

fn tar_gz_base64(dir: &Path) -> String {
    let output = std::process::Command::new("tar")
        .args(["-czf", "-", "-C", dir.to_str().unwrap(), "."])
        .output()
        .expect("tar");
    assert!(
        output.status.success(),
        "tar failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    base64::engine::general_purpose::STANDARD.encode(output.stdout)
}

fn free_port() -> u16 {
    let l = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
    l.local_addr().unwrap().port()
}

struct Env {
    root: PathBuf,
    base: String,
    server: Option<Child>,
    http: reqwest::Client,
    user1_key: String,
    project_a: String,
    project_b: String,
    project_c: String,
    team1: String,
    team2: String,
    read_key: String,
    deployment_ids: Vec<String>,
}

impl Env {
    fn child_env(&self, cmd: &mut Command, token: Option<&str>, cwd: Option<&Path>) {
        cmd.env("HOME", self.root.join("home"))
            .env("XDG_CONFIG_HOME", self.root.join("xdg"))
            .env("RUNWAY_ENV", "development")
            .env_remove("RUNWAY_TOKEN")
            .env_remove("RUNWAY_API_KEY")
            .env_remove("RUNWAY_KEY")
            .env_remove("RUNWAY_SERVER")
            .env_remove("RUNWAY_PROFILE")
            .env_remove("RUNWAY_URL");
        if let Some(token) = token {
            cmd.env("RUNWAY_SERVER", &self.base)
                .env("RUNWAY_TOKEN", token);
        }
        if let Some(cwd) = cwd {
            cmd.current_dir(cwd);
        }
    }

    async fn cli(
        &self,
        args: &[&str],
        token: Option<&str>,
        cwd: Option<&Path>,
        stdin: Option<&str>,
    ) -> (i32, String, String) {
        let mut cmd = Command::new(binary());
        cmd.args(args);
        self.child_env(&mut cmd, token, cwd);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().expect("spawn runway");
        if let Some(input) = stdin {
            let mut stdin_pipe = child.stdin.take().unwrap();
            stdin_pipe.write_all(input.as_bytes()).await.unwrap();
            stdin_pipe.shutdown().await.ok();
        } else {
            drop(child.stdin.take());
        }
        let out = child.wait_with_output().await.expect("runway output");
        (
            out.status.code().unwrap_or(-1),
            String::from_utf8_lossy(&out.stdout).to_string(),
            String::from_utf8_lossy(&out.stderr).to_string(),
        )
    }

    async fn api(
        &self,
        method: reqwest::Method,
        path: &str,
        key: &str,
        body: Option<Value>,
    ) -> (u16, Value) {
        let mut req = self
            .http
            .request(method, format!("{}{path}", self.base))
            .bearer_auth(key);
        if let Some(body) = body {
            req = req.json(&body);
        }
        let resp = req.send().await.expect("api request");
        let status = resp.status().as_u16();
        let value: Value = resp.json().await.unwrap_or(Value::Null);
        (status, value)
    }

    async fn project_current(&self, project_id: &str) -> Option<String> {
        let (status, value) = self
            .api(
                reqwest::Method::GET,
                &format!("/api/v1/projects/{project_id}"),
                &self.user1_key,
                None,
            )
            .await;
        assert_eq!(status, 200, "project get: {value}");
        value["production_deployment_id"]
            .as_str()
            .map(str::to_string)
    }

    async fn deployment_id_newest(&self, project_id: &str) -> String {
        let (status, value) = self
            .api(
                reqwest::Method::GET,
                &format!("/api/v1/projects/{project_id}/deployments?limit=1"),
                &self.user1_key,
                None,
            )
            .await;
        assert_eq!(status, 200, "deployments: {value}");
        value["deployments"][0]["id"]
            .as_str()
            .expect("deployment id")
            .to_string()
    }

    fn cleanup(&mut self) {
        if let Some(mut server) = self.server.take() {
            let _ = server.start_kill();
            let deadline = Instant::now() + Duration::from_secs(3);
            while Instant::now() < deadline {
                match server.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                    Err(_) => break,
                }
            }
            if server.try_wait().ok().flatten().is_none() {
                eprintln!("e2e cleanup: server process did not exit after kill");
            }
        }
        // Remove only resources verified by full deployment id or full team
        // id labels. Never disconnect arbitrary endpoints or shared Traefik.
        for dep in &self.deployment_ids {
            remove_containers_for_deployment(dep);
            remove_labeled_networks("runway.deployment_id", dep);
        }
        for team in [self.team1.as_str(), self.team2.as_str()] {
            if !team.is_empty() {
                remove_labeled_networks("runway.workspace_id", team);
            }
        }
    }
}

/// Remove containers carrying the exact full deployment id label.
fn remove_containers_for_deployment(deployment_id: &str) {
    let Ok(out) = std::process::Command::new("docker")
        .args([
            "ps",
            "-aq",
            "--filter",
            &format!("label=runway.deployment_id={deployment_id}"),
        ])
        .output()
    else {
        eprintln!("e2e cleanup: docker ps failed for {deployment_id}");
        return;
    };
    for id in String::from_utf8_lossy(&out.stdout).split_whitespace() {
        // Verify the full label before touching the container.
        let label = std::process::Command::new("docker")
            .args([
                "inspect",
                "--format",
                "{{index .Config.Labels \"runway.deployment_id\"}}",
                id,
            ])
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_default();
        if label != deployment_id {
            eprintln!("e2e cleanup: skipping container {id} with unexpected label {label:?}");
            continue;
        }
        let rm = std::process::Command::new("docker")
            .args(["rm", "-f", id])
            .output();
        if !matches!(rm, Ok(ref o) if o.status.success()) {
            eprintln!("e2e cleanup: could not remove container {id}");
        }
    }
}

/// Remove networks matching a full label value. If endpoints remain (for
/// example a shared container attached by another process), leave it alone
/// and report it instead of disconnecting anything.
fn remove_labeled_networks(label: &str, value: &str) {
    let Ok(out) = std::process::Command::new("docker")
        .args([
            "network",
            "ls",
            "-q",
            "--filter",
            &format!("label={label}={value}"),
        ])
        .output()
    else {
        eprintln!("e2e cleanup: docker network ls failed for {label}={value}");
        return;
    };
    for id in String::from_utf8_lossy(&out.stdout).split_whitespace() {
        let check = std::process::Command::new("docker")
            .args([
                "network",
                "inspect",
                "--format",
                &format!("{{{{index .Labels \"{label}\"}}}}"),
                id,
            ])
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_default();
        if check != value {
            eprintln!("e2e cleanup: skipping network {id} with unexpected label {check:?}");
            continue;
        }
        let rm = std::process::Command::new("docker")
            .args(["network", "rm", id])
            .output();
        if !matches!(rm, Ok(ref o) if o.status.success()) {
            let attached = std::process::Command::new("docker")
                .args(["network", "inspect", "--format", "{{len .Containers}}", id])
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .unwrap_or_default();
            eprintln!(
                "e2e cleanup: could not remove network {id} ({label}={value}); attached endpoints: {attached}"
            );
        }
    }
}
impl Drop for Env {
    fn drop(&mut self) {
        self.cleanup();
        remove_scratch_root(&self.root);
    }
}

/// Root-owned files copied out of build containers cannot be removed by the
/// test user directly; clear them through a throwaway container first.
fn remove_scratch_root(root: &Path) {
    if !root.exists() {
        return;
    }
    let name = format!(
        "rw-e2e-clean-{}",
        root.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("scratch")
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect::<String>()
    );
    let helper = std::process::Command::new("docker")
        .args([
            "run",
            "--rm",
            "--name",
            &name,
            "--network",
            "none",
            "--entrypoint",
            "sh",
            "-v",
            &format!("{}:/w", root.display()),
            "node:24-alpine",
            "-c",
            "rm -rf /w/* /w/.[!.]* /w/..?* 2>/dev/null || true",
        ])
        .output();
    if !matches!(helper, Ok(ref o) if o.status.success()) {
        eprintln!(
            "e2e cleanup: docker helper could not clear {}",
            root.display()
        );
        let _ = std::process::Command::new("docker")
            .args(["rm", "-f", &name])
            .output();
    }
    if std::fs::remove_dir_all(root).is_err() && root.exists() {
        eprintln!("e2e cleanup: leftover scratch directory {}", root.display());
    }
}

struct StdioMcp {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: i64,
}

impl StdioMcp {
    async fn start(env: &Env, token: &str, cwd: &Path) -> Self {
        let mut cmd = Command::new(binary());
        cmd.args(["mcp", "serve"]);
        env.child_env(&mut cmd, Some(token), Some(cwd));
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().expect("spawn mcp serve");
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let mut mcp = Self {
            child,
            stdin,
            stdout,
            next_id: 0,
        };
        let init = mcp
            .request(
                "initialize",
                json!({
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "e2e-stdio", "version": "1"}
                }),
            )
            .await;
        assert!(
            init["result"]["serverInfo"]["name"] == "runway",
            "init: {init}"
        );
        mcp.stdin
            .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n")
            .await
            .unwrap();
        mcp.stdin.flush().await.unwrap();
        mcp
    }

    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.next_id += 1;
        let id = self.next_id;
        let line = serde_json::to_string(&json!({
            "jsonrpc": "2.0", "id": id, "method": method, "params": params
        }))
        .unwrap();
        self.stdin.write_all(line.as_bytes()).await.unwrap();
        self.stdin.write_all(b"\n").await.unwrap();
        self.stdin.flush().await.unwrap();
        loop {
            let mut buf = String::new();
            let n = self.stdout.read_line(&mut buf).await.unwrap();
            assert!(n > 0, "mcp serve closed stdout before response to {method}");
            let v: Value = serde_json::from_str(buf.trim())
                .unwrap_or_else(|e| panic!("bad stdio JSON {buf:?}: {e}"));
            if v.get("id") == Some(&json!(id)) {
                return v;
            }
        }
    }

    async fn tool(&mut self, name: &str, args: Value) -> (bool, Value, String) {
        let v = self
            .request("tools/call", json!({"name": name, "arguments": args}))
            .await;
        let result = v["result"].clone();
        let err = result["isError"].as_bool().unwrap_or(false);
        let text = result["content"][0]["text"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let structured = result["structuredContent"].clone();
        (err, structured, text)
    }

    async fn close(mut self) {
        let _ = self.child.start_kill();
        let _ = self.child.wait().await;
    }
}

struct HttpMcp {
    http: reqwest::Client,
    url: String,
    key: String,
    session: String,
    next_id: i64,
}

impl HttpMcp {
    async fn start(http: &reqwest::Client, url: &str, key: &str) -> Self {
        let resp = http
            .post(url)
            .bearer_auth(key)
            .json(&json!({
                "jsonrpc":"2.0","id":1,"method":"initialize",
                "params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"e2e-http","version":"1"}}
            }))
            .send()
            .await
            .unwrap();
        let session = resp
            .headers()
            .get("mcp-session-id")
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();
        let v: Value = resp.json().await.unwrap();
        assert_eq!(v["result"]["serverInfo"]["name"], "runway");
        Self {
            http: http.clone(),
            url: url.into(),
            key: key.into(),
            session,
            next_id: 2,
        }
    }

    async fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        let resp = self
            .http
            .post(&self.url)
            .bearer_auth(&self.key)
            .header("mcp-session-id", &self.session)
            .json(&json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))
            .send()
            .await
            .unwrap();
        assert!(
            resp.status().is_success(),
            "HTTP MCP {method}: {}",
            resp.status()
        );
        resp.json().await.unwrap()
    }

    async fn tool(&mut self, name: &str, args: Value) -> (bool, Value, String) {
        let v = self
            .request("tools/call", json!({"name": name, "arguments": args}))
            .await;
        let result = v["result"].clone();
        let err = result["isError"].as_bool().unwrap_or(false);
        let text = result["content"][0]["text"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let structured = result["structuredContent"].clone();
        (err, structured, text)
    }
}

async fn wait_health(http: &reqwest::Client, base: &str) {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        if let Ok(resp) = http.get(format!("{base}/health")).send().await {
            if resp.status().is_success() {
                return;
            }
        }
        assert!(
            Instant::now() < deadline,
            "runway serve did not become healthy"
        );
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

fn bootstrap_key(env_root: &Path, db_url: &str, email: &str, username: &str) -> String {
    let output = std::process::Command::new(binary())
        .args([
            "bootstrap",
            "--email",
            email,
            "--username",
            username,
            "--password",
            "e2e-pass-123",
        ])
        .env("HOME", env_root.join("home"))
        .env("XDG_CONFIG_HOME", env_root.join("xdg"))
        .env("APP_HOSTNAME", "127.0.0.1")
        .env("DEPLOY_DOMAIN", "deploy.localhost")
        .env("DATABASE_URL", db_url)
        .env("SECRET_KEY", "e2e-secret-key")
        .env("ENCRYPTION_KEY", "e2e-encryption-key")
        .env("DISABLE_TLS", "true")
        .env("RUNWAY_ENV", "development")
        .env("DATA_DIR", env_root.join("data"))
        .output()
        .expect("bootstrap");
    assert!(
        output.status.success(),
        "bootstrap failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .find_map(|l| l.strip_prefix("api_key:").map(|v| v.trim().to_string()))
        .expect("bootstrap api_key line")
}

async fn wait_concluded_http(env: &Env, dep_id: &str) -> Value {
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        let (status, value) = env
            .api(
                reqwest::Method::GET,
                &format!("/api/v1/deployments/{dep_id}"),
                &env.user1_key,
                None,
            )
            .await;
        assert_eq!(status, 200, "deployment get: {value}");
        if value["conclusion"].is_string() {
            assert_eq!(
                value["conclusion"], "succeeded",
                "deployment {dep_id} failed: {value}"
            );
            let name = value["container_name"]
                .as_str()
                .expect("deployment exposes container_name");
            assert!(
                name.starts_with("runway-dep-"),
                "deployment container must be runway-*: {name}"
            );
            let label = std::process::Command::new("docker")
                .args([
                    "inspect",
                    "--format",
                    "{{index .Config.Labels \"com.runway.role\"}}",
                    name,
                ])
                .output()
                .expect("docker inspect deployment container");
            assert!(
                label.status.success(),
                "docker inspect failed for {name}: {}",
                String::from_utf8_lossy(&label.stderr)
            );
            assert_eq!(
                String::from_utf8_lossy(&label.stdout).trim(),
                "deployment",
                "container {name} must carry com.runway.role=deployment"
            );
            return value;
        }
        assert!(
            Instant::now() < deadline,
            "deployment {dep_id} timed out: {value}"
        );
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
}

#[test]
fn phase2_cli_stdio_http_mcp_end_to_end() {
    let child = std::thread::Builder::new()
        .name("phase2-e2e".into())
        .stack_size(48 * 1024 * 1024)
        .spawn(|| {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .thread_stack_size(48 * 1024 * 1024)
                .enable_all()
                .build()
                .expect("runtime");
            rt.block_on(e2e_body());
        })
        .expect("spawn e2e thread");
    if let Err(panic) = child.join() {
        std::panic::resume_unwind(panic);
    }
}

async fn e2e_body() {
    let base_url = base_db_url();
    let tag = runway_core::slugify::token_hex(6);
    let db_name = format!("rw_e2e_{tag}");
    // Create fresh scratch database.
    {
        use sqlx::Connection as _;
        let mut conn = sqlx::PgConnection::connect(&base_url)
            .await
            .expect("connect admin db");
        sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
            "CREATE DATABASE \"{db_name}\""
        )))
        .execute(&mut conn)
        .await
        .expect("create scratch db");
        let _ = conn.close().await;
    }
    let scratch_url = scratch_url(&base_url, &db_name);
    let root = scratch_root(&tag);
    let _ = std::fs::create_dir_all(root.join("home"));
    let _ = std::fs::create_dir_all(root.join("xdg"));
    let data_dir = root.join("data");
    let _ = std::fs::create_dir_all(&data_dir);
    // Runner override: use the node image already present in the local daemon.
    write_file(
        &data_dir.join("runner-overrides.json"),
        &serde_json::to_string(&json!({"runners":{"node-20":{"image":"node:24-alpine"}}})).unwrap(),
    );
    let log_path = root.join("server.log");
    let log = std::fs::File::create(&log_path).expect("log file");
    let port = free_port();
    let base = format!("http://127.0.0.1:{port}");
    let http = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(200))
        .build()
        .unwrap();

    let mut server = Command::new(binary());
    server
        .arg("serve")
        .env("HOME", root.join("home"))
        .env("XDG_CONFIG_HOME", root.join("xdg"))
        .env("APP_HOSTNAME", "127.0.0.1")
        .env("DEPLOY_DOMAIN", "deploy.localhost")
        .env("DATABASE_URL", &scratch_url)
        .env("SECRET_KEY", "e2e-secret-key")
        .env("ENCRYPTION_KEY", "e2e-encryption-key")
        .env("DISABLE_TLS", "true")
        .env("RUNWAY_ENV", "development")
        .env("DATA_DIR", &data_dir)
        .env("HOST_DATA_DIR", &data_dir)
        .env("RUNWAY_LISTEN", format!("127.0.0.1:{port}"))
        .env("MONITOR_INTERVAL_SECONDS", "1")
        .env("RECONCILE_INTERVAL_SECONDS", "30")
        .env("RUNWAY_DISABLE_EDGE_RECONCILE", "true")
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    let server_child = server.spawn().expect("spawn runway serve");
    wait_health(&http, &base).await;

    // Bootstrap two users/teams and one read-only project-scoped key.
    let key1 = bootstrap_key(
        &root,
        &scratch_url,
        &format!("e2e1-{tag}@runway.test"),
        &format!("e2e1{tag}"),
    );
    let key2 = bootstrap_key(
        &root,
        &scratch_url,
        &format!("e2e2-{tag}@runway.test"),
        &format!("e2e2{tag}"),
    );

    let mut env = Env {
        root: root.clone(),
        base: base.clone(),
        server: Some(server_child),
        http: http.clone(),
        user1_key: key1.clone(),
        project_a: String::new(),
        project_b: String::new(),
        project_c: String::new(),
        team1: String::new(),
        team2: String::new(),
        read_key: String::new(),
        deployment_ids: Vec::new(),
    };

    // Seed project A/B (user1), project C (user2), key scoped to A read-only.
    let (st, project) = env.api(reqwest::Method::POST, "/api/v1/projects", &key1, Some(json!({
        "name": format!("e2e-a-{tag}"), "provider": "upload", "repo_full_name": format!("e2e/a-{tag}"), "preset": "static"
    }))).await;
    assert_eq!(st, 201, "project A: {project}");
    env.project_a = project["id"].as_str().unwrap().to_string();
    let (st, project) = env.api(reqwest::Method::POST, "/api/v1/projects", &key1, Some(json!({
        "name": format!("e2e-b-{tag}"), "provider": "upload", "repo_full_name": format!("e2e/b-{tag}"), "preset": "static"
    }))).await;
    assert_eq!(st, 201, "project B: {project}");
    env.project_b = project["id"].as_str().unwrap().to_string();
    let (st, teams) = env
        .api(reqwest::Method::GET, "/api/v1/teams", &key2, None)
        .await;
    assert_eq!(st, 200, "teams: {teams}");
    env.team2 = teams["teams"][0]["id"].as_str().unwrap().to_string();
    let (st, teams1) = env
        .api(reqwest::Method::GET, "/api/v1/teams", &key1, None)
        .await;
    assert_eq!(st, 200, "teams1: {teams1}");
    env.team1 = teams1["teams"][0]["id"].as_str().unwrap().to_string();
    let (st, project) = env.api(reqwest::Method::POST, "/api/v1/projects", &key2, Some(json!({
        "name": format!("e2e-c-{tag}"), "provider": "upload", "repo_full_name": format!("e2e/c-{tag}"), "preset": "static"
    }))).await;
    assert_eq!(st, 201, "project C: {project}");
    env.project_c = project["id"].as_str().unwrap().to_string();
    let (st, key) = env
        .api(
            reqwest::Method::POST,
            "/api/v1/keys",
            &key1,
            Some(json!({
                "name": "read-a", "project_id": env.project_a
            })),
        )
        .await;
    assert_eq!(st, 201, "scoped key: {key}");
    env.read_key = key["token"].as_str().unwrap().to_string();
    assert_eq!(key["scopes"], json!(["read"]));

    // ---- Safety through CLI -------------------------------------------------
    // Login profile with token from stdin (never an argument).
    let (code, out, err) = env
        .cli(
            &[
                "login",
                "--profile",
                "e2e",
                "--server",
                &env.base,
                "--token-stdin",
            ],
            None,
            None,
            Some(&key1),
        )
        .await;
    assert_eq!(code, 0, "login: {out} {err}");
    assert!(env.root.join("xdg/runway/config.json").exists());
    let (code, out, err) = env
        .cli(&["profile", "list", "--json"], None, None, None)
        .await;
    assert_eq!(code, 0, "profile list: {out} {err}");
    let profiles: Value = serde_json::from_str(&out).unwrap();
    assert!(profiles["profiles"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["name"] == "e2e" && p["active"] == true));

    // Multi-server profiles: sign in a second profile, use it, switch back.
    let (code, out, err) = env
        .cli(
            &[
                "login",
                "--profile",
                "other",
                "--server",
                &env.base,
                "--token-stdin",
            ],
            None,
            None,
            Some(&key2),
        )
        .await;
    assert_eq!(code, 0, "second profile login: {out} {err}");
    let (code, out, err) = env
        .cli(
            &["--profile", "other", "whoami", "--json"],
            None,
            None,
            None,
        )
        .await;
    assert_eq!(code, 0, "whoami other profile: {out} {err}");
    let me: Value = serde_json::from_str(&out).unwrap();
    assert!(
        me["email"]
            .as_str()
            .unwrap_or("")
            .starts_with(&format!("e2e2-{tag}")),
        "profile isolated: {me}"
    );
    assert_eq!(me["profile"], "other");
    let (code, _, err) = env.cli(&["profile", "use", "e2e"], None, None, None).await;
    assert_eq!(code, 0, "profile switch: {err}");
    let (code, out, err) = env
        .cli(&["profile", "list", "--json"], None, None, None)
        .await;
    assert_eq!(code, 0, "profile list after switch: {out} {err}");
    let profiles: Value = serde_json::from_str(&out).unwrap();
    assert!(profiles["profiles"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["name"] == "e2e" && p["active"] == true));

    // mcp install previews/writes safely and preserves existing client config.
    let install_dir = root.join("install-test");
    write_file(
        &install_dir.join(".mcp.json"),
        "{\n  \"theme\": \"dark\",\n  \"mcpServers\": {\n    \"other\": { \"command\": \"other-mcp\" }\n  }\n}\n",
    );
    let (code, out, err) = env
        .cli(
            &["mcp", "install", "claude"],
            None,
            Some(&install_dir),
            None,
        )
        .await;
    assert_eq!(code, 0, "mcp install claude: {out} {err}");
    assert!(out.contains("Change: add/update mcpServers.runway"));
    let installed: Value =
        serde_json::from_str(&std::fs::read_to_string(install_dir.join(".mcp.json")).unwrap())
            .unwrap();
    assert_eq!(installed["theme"], "dark");
    assert_eq!(installed["mcpServers"]["other"]["command"], "other-mcp");
    assert_eq!(
        installed["mcpServers"]["runway"]["args"],
        json!(["mcp", "serve"])
    );
    assert_eq!(
        installed["mcpServers"]["runway"]["env"]["RUNWAY_PROFILE"],
        "e2e"
    );

    // Read-only key cannot write via CLI; project A key cannot reach B or C.
    let (code, out, err) = env
        .cli(
            &["project", "update", &env.project_a, "--name", "hacked"],
            Some(&env.read_key),
            None,
            None,
        )
        .await;
    assert_ne!(code, 0, "read-only key PATCH must fail: {out} {err}");
    assert!(
        err.to_lowercase().contains("manage") || err.to_lowercase().contains("scope"),
        "err: {err}"
    );
    let scope_dir = root.join("scope-a");
    write_file(
        &scope_dir.join(".runway/project.json"),
        &serde_json::to_string(&json!({"project_id": env.project_a, "project_name": "A"})).unwrap(),
    );
    let (code, out, err) = env
        .cli(
            &["env", "set", "BLOCKED=1", "--yes"],
            Some(&env.read_key),
            Some(&scope_dir),
            None,
        )
        .await;
    assert_ne!(code, 0, "read-only env write must fail: {out} {err}");
    assert!(
        err.to_lowercase().contains("env") || err.to_lowercase().contains("scope"),
        "env scope error: {err}"
    );
    let (code, out, err) = env
        .cli(
            &["deployment", "create", &env.project_a, "--yes"],
            Some(&env.read_key),
            None,
            None,
        )
        .await;
    assert_ne!(code, 0, "read-only deploy must fail: {out} {err}");
    let (code, out, err) = env
        .cli(
            &["project", "show", &env.project_b],
            Some(&env.read_key),
            None,
            None,
        )
        .await;
    assert_ne!(
        code, 0,
        "project-scoped CLI access to B must fail: {out} {err}"
    );
    let (code, out, err) = env
        .cli(&["project", "show", &env.project_c], None, None, None)
        .await;
    assert_ne!(
        code, 0,
        "cross-team CLI project read must fail: {out} {err}"
    );
    let (code, out, err) = env
        .cli(&["team", "show", &env.team2], None, None, None)
        .await;
    assert_ne!(code, 0, "cross-team team read must fail: {out} {err}");

    // Team webhook delete --team must target the webhook id, not the team id.
    let (st, wh) = env
        .api(
            reqwest::Method::POST,
            &format!("/api/v1/teams/{}/webhooks", env.team1),
            &key1,
            Some(json!({"name": "e2e team hook", "url": "https://example.test/hook"})),
        )
        .await;
    assert_eq!(st, 201, "team webhook create: {wh}");
    let wh_id = wh["id"].as_str().unwrap().to_string();
    let (code, out, err) = env
        .cli(
            &["webhook", "delete", "--team", &env.team1, &wh_id, "--yes"],
            None,
            None,
            None,
        )
        .await;
    assert_eq!(code, 0, "team webhook delete: {out} {err}");
    assert!(out.contains(&format!("Deleted webhook {wh_id}")), "{out}");
    let (st, hooks) = env
        .api(
            reqwest::Method::GET,
            &format!("/api/v1/teams/{}/webhooks", env.team1),
            &key1,
            None,
        )
        .await;
    assert_eq!(st, 200, "team webhook list: {hooks}");
    assert!(
        !hooks["webhooks"]
            .as_array()
            .unwrap()
            .iter()
            .any(|w| w["id"] == json!(wh_id)),
        "team webhook should be deleted: {hooks}"
    );

    // ---- ONLY CLI: deploy, watch, roll back ---------------------------------
    let cli_app = root.join("cli-app");
    let _ = std::fs::create_dir_all(&cli_app);
    write_file(
        &cli_app.join("index.html"),
        "<!doctype html><h1>e2e cli v1</h1>",
    );
    let (code, out, err) = env
        .cli(
            &[
                "project",
                "create",
                &format!("e2e-cli-{tag}"),
                "--provider",
                "upload",
                "--preset",
                "static",
                "--link",
            ],
            None,
            Some(&cli_app),
            None,
        )
        .await;
    assert_eq!(code, 0, "cli project create: {out} {err}");
    let link: Value = serde_json::from_str(
        &std::fs::read_to_string(cli_app.join(".runway/project.json")).unwrap(),
    )
    .unwrap();
    let cli_pid = link["project_id"].as_str().unwrap().to_string();

    let (code, out, err) = env
        .cli(&["deploy", "--yes", "--follow"], None, Some(&cli_app), None)
        .await;
    assert_eq!(code, 0, "cli deploy v1: {out} {err}");
    assert!(out.contains("Deployment "), "cli deploy output: {out}");
    let cli_v1 = env.deployment_id_newest(&cli_pid).await;
    env.deployment_ids.push(cli_v1.clone());
    wait_concluded_http(&env, &cli_v1).await;

    write_file(
        &cli_app.join("index.html"),
        "<!doctype html><h1>e2e cli v2</h1>",
    );
    let (code, out, err) = env
        .cli(&["deploy", "--yes", "--follow"], None, Some(&cli_app), None)
        .await;
    assert_eq!(code, 0, "cli deploy v2: {out} {err}");
    let cli_v2 = env.deployment_id_newest(&cli_pid).await;
    assert_ne!(cli_v1, cli_v2);
    env.deployment_ids.push(cli_v2.clone());
    wait_concluded_http(&env, &cli_v2).await;

    let (code, out, err) = env
        .cli(&["rollback", "--yes"], None, Some(&cli_app), None)
        .await;
    assert_eq!(code, 0, "cli rollback: {out} {err}");
    assert_eq!(
        env.project_current(&cli_pid).await.as_deref(),
        Some(cli_v1.as_str()),
        "CLI rollback should restore {cli_v1}: {out}"
    );
    println!("E2E CLI: deploy {cli_v1} -> watch -> deploy {cli_v2} -> rollback -> {cli_v1} OK");

    // ---- ONLY stdio MCP: deploy, watch, roll back ----------------------------
    let stdio_app_v1 = root.join("stdio-v1");
    let stdio_app_v2 = root.join("stdio-v2");
    write_file(
        &stdio_app_v1.join("index.html"),
        "<!doctype html><h1>e2e stdio v1</h1>",
    );
    write_file(
        &stdio_app_v2.join("index.html"),
        "<!doctype html><h1>e2e stdio v2</h1>",
    );
    let stdio_tar1 = tar_gz_base64(&stdio_app_v1);
    let stdio_tar2 = tar_gz_base64(&stdio_app_v2);
    let mut stdio = StdioMcp::start(&env, &key1, &root).await;
    let tools = stdio.request("tools/list", json!({})).await;
    assert!(tools["result"]["tools"].as_array().unwrap().len() >= 20);
    let (err, created, text) = stdio
        .tool(
            "create_project",
            json!({
                "name": format!("e2e-stdio-{tag}"), "provider": "upload", "preset": "static"
            }),
        )
        .await;
    assert!(!err, "stdio create_project: {text}");
    let stdio_pid = created["id"].as_str().unwrap().to_string();

    let (err, preview, text) = stdio
        .tool(
            "deploy_project",
            json!({
                "project_id": stdio_pid, "source_tar_gz_base64": stdio_tar1
            }),
        )
        .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "stdio deploy preview: {text}"
    );
    let (err, dep1, text) = stdio
        .tool(
            "deploy_project",
            json!({
                "project_id": stdio_pid, "confirm": true, "source_tar_gz_base64": stdio_tar1
            }),
        )
        .await;
    assert!(!err, "stdio deploy v1: {text}");
    let stdio_v1 = dep1["id"].as_str().unwrap().to_string();
    env.deployment_ids.push(stdio_v1.clone());
    let (err, watched, text) = stdio
        .tool(
            "watch_deployment",
            json!({"deployment_id": stdio_v1, "wait_seconds": 120}),
        )
        .await;
    assert!(!err, "stdio watch v1: {text}");
    assert_eq!(watched["conclusion"], "succeeded", "stdio watch: {text}");

    let (err, dep2, text) = stdio
        .tool(
            "deploy_project",
            json!({
                "project_id": stdio_pid, "confirm": true, "source_tar_gz_base64": stdio_tar2
            }),
        )
        .await;
    assert!(!err, "stdio deploy v2: {text}");
    let stdio_v2 = dep2["id"].as_str().unwrap().to_string();
    env.deployment_ids.push(stdio_v2.clone());
    let (err, watched2, text) = stdio
        .tool(
            "watch_deployment",
            json!({"deployment_id": stdio_v2, "wait_seconds": 120}),
        )
        .await;
    assert!(
        !err && watched2["conclusion"] == "succeeded",
        "stdio watch v2: {text}"
    );
    let (err, rb_preview, text) = stdio
        .tool(
            "rollback_environment",
            json!({
                "project_id": stdio_pid, "environment_id": "prod"
            }),
        )
        .await;
    assert!(
        !err && rb_preview["confirm_required"] == json!(true),
        "stdio rollback preview: {text}"
    );
    assert_eq!(
        rb_preview["preview"]["current_deployment_id"],
        json!(stdio_v2)
    );
    assert_eq!(
        rb_preview["preview"]["previous_deployment_id"],
        json!(stdio_v1)
    );
    let (err, rb, text) = stdio
        .tool(
            "rollback_environment",
            json!({
                "project_id": stdio_pid, "environment_id": "prod", "confirm": true
            }),
        )
        .await;
    assert!(!err, "stdio rollback: {text}");
    assert_eq!(
        rb["deployment_id"],
        json!(stdio_v1),
        "stdio rollback result: {text}"
    );
    let (err, project_after, text) = stdio
        .tool("get_project", json!({"project_id": stdio_pid}))
        .await;
    assert!(!err, "stdio get_project: {text}");
    assert_eq!(
        project_after["project"]["production_deployment_id"],
        json!(stdio_v1)
    );
    stdio.close().await;
    println!("E2E stdio MCP: deploy {stdio_v1} -> watch -> deploy {stdio_v2} -> rollback -> {stdio_v1} OK");

    // Safety through stdio MCP with the read-only project-A key.
    let mut stdio_read = StdioMcp::start(&env, &env.read_key, &root).await;
    let (err, projects, text) = stdio_read.tool("search_projects", json!({})).await;
    assert!(!err, "stdio search_projects: {text}");
    let items = projects["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], json!(env.project_a));
    let (err, _, _) = stdio_read
        .tool("get_project", json!({"project_id": env.project_b}))
        .await;
    assert!(err, "stdio scoped key cannot reach B");
    let (err, _, _) = stdio_read
        .tool("get_project", json!({"project_id": env.project_c}))
        .await;
    assert!(err, "stdio cross-team deny");
    let (err, _, msg) = stdio_read
        .tool(
            "manage_env",
            json!({
                "project_id": env.project_a, "confirm": true, "vars": [{"key":"X","value":"1"}]
            }),
        )
        .await;
    assert!(
        err && msg.contains("env"),
        "stdio read-only env write denied: {msg}"
    );
    let (err, _, _) = stdio_read.tool("search_teams", json!({})).await;
    assert!(err, "stdio restricted key team read denied");
    stdio_read.close().await;

    // ---- ONLY Streamable HTTP MCP: deploy, watch, roll back -----------------
    let http_app_v1 = root.join("http-v1");
    let http_app_v2 = root.join("http-v2");
    write_file(
        &http_app_v1.join("index.html"),
        "<!doctype html><h1>e2e http v1</h1>",
    );
    write_file(
        &http_app_v2.join("index.html"),
        "<!doctype html><h1>e2e http v2</h1>",
    );
    let http_tar1 = tar_gz_base64(&http_app_v1);
    let http_tar2 = tar_gz_base64(&http_app_v2);
    let mcp_url = format!("{base}/api/mcp");
    let mut hmcp = HttpMcp::start(&http, &mcp_url, &key1).await;
    let (err, created, text) = hmcp
        .tool(
            "create_project",
            json!({
                "name": format!("e2e-http-{tag}"), "provider": "upload", "preset": "static"
            }),
        )
        .await;
    assert!(!err, "http create_project: {text}");
    let http_pid = created["id"].as_str().unwrap().to_string();
    let (err, preview, text) = hmcp
        .tool(
            "deploy_project",
            json!({
                "project_id": http_pid, "source_tar_gz_base64": http_tar1
            }),
        )
        .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "http deploy preview: {text}"
    );
    assert!(env.project_current(&env.project_a).await.is_none());
    let (err, dep1, text) = hmcp
        .tool(
            "deploy_project",
            json!({
                "project_id": http_pid, "confirm": true, "source_tar_gz_base64": http_tar1
            }),
        )
        .await;
    assert!(!err, "http deploy v1: {text}");
    let http_v1 = dep1["id"].as_str().unwrap().to_string();
    env.deployment_ids.push(http_v1.clone());
    let (err, watched, text) = hmcp
        .tool(
            "watch_deployment",
            json!({"deployment_id": http_v1, "wait_seconds": 120}),
        )
        .await;
    assert!(!err, "http watch v1: {text}");
    assert_eq!(watched["conclusion"], "succeeded", "http watch: {text}");
    let (err, dep2, text) = hmcp
        .tool(
            "deploy_project",
            json!({
                "project_id": http_pid, "confirm": true, "source_tar_gz_base64": http_tar2
            }),
        )
        .await;
    assert!(!err, "http deploy v2: {text}");
    let http_v2 = dep2["id"].as_str().unwrap().to_string();
    env.deployment_ids.push(http_v2.clone());
    let (err, watched2, text) = hmcp
        .tool(
            "watch_deployment",
            json!({"deployment_id": http_v2, "wait_seconds": 120}),
        )
        .await;
    assert!(
        !err && watched2["conclusion"] == "succeeded",
        "http watch v2: {text}"
    );
    let (err, rb_preview, text) = hmcp
        .tool(
            "rollback_environment",
            json!({
                "project_id": http_pid, "environment_id": "prod"
            }),
        )
        .await;
    assert!(
        !err && rb_preview["confirm_required"] == json!(true),
        "http rollback preview: {text}"
    );
    let (err, rb, text) = hmcp
        .tool(
            "rollback_environment",
            json!({
                "project_id": http_pid, "environment_id": "prod", "confirm": true
            }),
        )
        .await;
    assert!(!err, "http rollback: {text}");
    assert_eq!(
        rb["deployment_id"],
        json!(http_v1),
        "http rollback result: {text}"
    );
    let (err, project_after, text) = hmcp
        .tool("get_project", json!({"project_id": http_pid}))
        .await;
    assert!(
        !err && project_after["project"]["production_deployment_id"] == json!(http_v1),
        "http project after: {text}"
    );
    println!(
        "E2E HTTP MCP: deploy {http_v1} -> watch -> deploy {http_v2} -> rollback -> {http_v1} OK"
    );

    // Safety through HTTP MCP with read-only project-A key.
    let mut hread = HttpMcp::start(&http, &mcp_url, &env.read_key).await;
    let (err, projects, text) = hread.tool("search_projects", json!({})).await;
    assert!(!err, "http read search_projects: {text}");
    assert_eq!(projects["items"].as_array().unwrap().len(), 1);
    assert_eq!(projects["items"][0]["id"], json!(env.project_a));
    let (err, _, _) = hread
        .tool("get_project", json!({"project_id": env.project_b}))
        .await;
    assert!(err, "http scoped key cannot reach B");
    let (err, _, _) = hread
        .tool("get_project", json!({"project_id": env.project_c}))
        .await;
    assert!(err, "http cross-team deny");
    let (err, _, msg) = hread
        .tool(
            "manage_env",
            json!({
                "project_id": env.project_a, "confirm": true, "vars": [{"key":"X","value":"1"}]
            }),
        )
        .await;
    assert!(
        err && msg.contains("env"),
        "http read-only env write denied: {msg}"
    );
    let (err, _, _) = hread.tool("search_teams", json!({})).await;
    assert!(err);

    // Cleanup: delete our projects through the API (worker removes containers),
    // then remove any leftover containers/networks by recorded deployment id.
    for pid in [
        cli_pid.as_str(),
        stdio_pid.as_str(),
        http_pid.as_str(),
        env.project_a.as_str(),
        env.project_b.as_str(),
    ] {
        let _ = env
            .api(
                reqwest::Method::DELETE,
                &format!("/api/v1/projects/{pid}?confirm=true"),
                &key1,
                None,
            )
            .await;
    }
    tokio::time::sleep(Duration::from_secs(2)).await;
    env.cleanup();

    // Drop scratch database and files.
    {
        use sqlx::Connection as _;
        if let Ok(mut conn) = sqlx::PgConnection::connect(&base_url).await {
            let _ = sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
                "DROP DATABASE IF EXISTS \"{db_name}\" WITH (FORCE)"
            )))
            .execute(&mut conn)
            .await;
            let _ = conn.close().await;
        }
    }
    remove_scratch_root(&root);
}
