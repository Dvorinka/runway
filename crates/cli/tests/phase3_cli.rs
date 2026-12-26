//! Phase 3 CLI regressions: machine-readable MCP install output, stdio
//! initialize failure handling, and non-interactive confirmation on
//! destructive shortcuts. No database or network services are required.

use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

fn binary() -> &'static str {
    env!("CARGO_BIN_EXE_runway")
}

struct Scratch {
    root: PathBuf,
    home: PathBuf,
    xdg: PathBuf,
    cwd: PathBuf,
}

impl Scratch {
    fn new(tag: &str) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let base = std::env::var("HOME").unwrap_or_else(|_| ".".into());
        let root = PathBuf::from(base)
            .join(".cache")
            .join("runway-phase2-work")
            .join(format!(
                "phase3-cli-{tag}-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::SeqCst)
            ));
        let _ = std::fs::remove_dir_all(&root);
        let home = root.join("home");
        let xdg = root.join("xdg");
        let cwd = root.join("cwd");
        for dir in [&home, &xdg, &cwd] {
            std::fs::create_dir_all(dir).expect("scratch dir");
        }
        Self {
            root,
            home,
            xdg,
            cwd,
        }
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(binary());
        cmd.args(args)
            .current_dir(&self.cwd)
            .env_clear()
            .env("HOME", &self.home)
            .env("XDG_CONFIG_HOME", &self.xdg)
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .env("RUNWAY_SERVER", "http://127.0.0.1:9")
            .env("RUNWAY_TOKEN", "ak_test")
            .env("NO_PROXY", "127.0.0.1,localhost")
            .stdin(Stdio::null());
        cmd
    }

    fn run(&self, args: &[&str]) -> Output {
        self.command(args).output().expect("run runway")
    }

    fn tokio_command(&self, args: &[&str]) -> tokio::process::Command {
        let mut cmd = tokio::process::Command::new(binary());
        cmd.args(args)
            .current_dir(&self.cwd)
            .env_clear()
            .env("HOME", &self.home)
            .env("XDG_CONFIG_HOME", &self.xdg)
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .env("RUNWAY_SERVER", "http://127.0.0.1:9")
            .env("RUNWAY_TOKEN", "ak_test")
            .env("NO_PROXY", "127.0.0.1,localhost")
            .kill_on_drop(true);
        cmd
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).to_string()
}

#[test]
fn mcp_install_json_is_machine_readable_and_dry_run_does_not_write() {
    let scratch = Scratch::new("install-json");
    let out = scratch.run(&["mcp", "install", "claude", "--json"]);
    assert!(out.status.success(), "stderr: {}", text(&out.stderr));
    let stdout = text(&out.stdout);
    assert!(
        !stdout.contains("Config:") && !stdout.contains("Change:") && !stdout.contains("Wrote"),
        "json mode must not emit text preamble or footer: {stdout}"
    );
    let report: Value = serde_json::from_str(stdout.trim()).expect("single JSON document");
    assert_eq!(report["client"], "claude");
    assert_eq!(report["changed"], true);
    assert_eq!(report["written"], true);
    assert_eq!(report["dry_run"], false);
    assert_eq!(report["after"]["mcpServers"]["runway"]["command"], "runway");
    assert!(report["diff"].as_str().unwrap_or("").contains("+"));
    let installed: Value = serde_json::from_str(
        &std::fs::read_to_string(scratch.cwd.join(".mcp.json")).expect("written config"),
    )
    .unwrap();
    assert_eq!(
        installed["mcpServers"]["runway"]["args"],
        serde_json::json!(["mcp", "serve"])
    );

    let dry = Scratch::new("install-dry");
    let out = dry.run(&["mcp", "install", "cursor", "--json", "--dry-run"]);
    assert!(out.status.success(), "stderr: {}", text(&out.stderr));
    let report: Value = serde_json::from_str(text(&out.stdout).trim()).expect("JSON report");
    assert_eq!(report["dry_run"], true);
    assert_eq!(report["changed"], true);
    assert_eq!(report["written"], false);
    assert!(
        !dry.cwd.join(".cursor/mcp.json").exists(),
        "dry run must not create the client config"
    );
}

#[test]
fn mcp_install_text_mode_shows_a_concise_diff() {
    let scratch = Scratch::new("install-text");
    std::fs::write(
        scratch.cwd.join(".mcp.json"),
        "{\n  \"theme\": \"dark\"\n}\n",
    )
    .unwrap();
    let out = scratch.run(&["mcp", "install", "claude"]);
    assert!(out.status.success(), "stderr: {}", text(&out.stderr));
    let stdout = text(&out.stdout);
    assert!(
        stdout.contains("Change: add/update mcpServers.runway"),
        "{stdout}"
    );
    assert!(
        stdout.contains("\n+ "),
        "text mode should print a diff: {stdout}"
    );
    assert!(stdout.contains("\"runway\""), "{stdout}");
    let installed: Value = serde_json::from_str(
        &std::fs::read_to_string(scratch.cwd.join(".mcp.json")).expect("written config"),
    )
    .unwrap();
    assert_eq!(installed["theme"], "dark");
    assert_eq!(installed["mcpServers"]["runway"]["command"], "runway");
}

#[test]
fn destructive_shortcuts_refuse_without_yes_when_piped() {
    let scratch = Scratch::new("safety");
    for (args, preview, expected) in [
        (
            vec!["cancel", "deadbeef"],
            Some("would cancel deployment deadbeef"),
            "refusing to cancel deployment without --yes",
        ),
        (
            vec!["skip", "deadbeef"],
            Some("would skip deployment deadbeef"),
            "refusing to skip deployment without --yes",
        ),
        (
            vec!["redeploy", "deadbeef"],
            Some("would redeploy deployment deadbeef"),
            "refusing to redeploy deployment without --yes",
        ),
        (
            vec!["deployment", "redeploy", "deadbeef"],
            Some("would redeploy deployment deadbeef"),
            "refusing to redeploy deployment without --yes",
        ),
        (
            vec!["nodes", "token", "rm", "token-123"],
            None,
            "refusing to revoke node token token-123 without --yes",
        ),
    ] {
        let out = scratch.run(&args);
        let stdout = text(&out.stdout);
        let stderr = text(&out.stderr);
        assert_eq!(out.status.code(), Some(2), "{args:?}: {stderr}");
        assert!(stderr.contains(expected), "{args:?}: {stderr}");
        if let Some(preview) = preview {
            assert!(stdout.contains(preview), "{args:?} stdout: {stdout}");
        }
    }
}

#[tokio::test]
async fn link_agents_template_uses_confirmed_deploy_and_rollback_examples() {
    let scratch = Scratch::new("link-template");
    let project_id = "0123456789abcdef0123456789abcdef";
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.expect("accept");
        let request = read_http_request(&mut stream).await;
        assert!(
            request.starts_with(&format!("GET /api/v1/projects/{project_id}")),
            "{request}"
        );
        let body = format!(r#"{{"id":"{project_id}","name":"demo"}}"#);
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        stream.write_all(response.as_bytes()).await.unwrap();
        stream.flush().await.unwrap();
    });
    let mut cmd = scratch.tokio_command(&["link", project_id]);
    cmd.env("RUNWAY_SERVER", format!("http://{addr}"))
        .stdin(Stdio::null());
    let out = tokio::time::timeout(Duration::from_secs(10), cmd.output())
        .await
        .expect("link timeout")
        .expect("run link");
    tokio::time::timeout(Duration::from_secs(5), server)
        .await
        .expect("mock server timeout")
        .expect("mock server task");
    assert!(out.status.success(), "stderr: {}", text(&out.stderr));
    let guide =
        std::fs::read_to_string(scratch.cwd.join(".runway/AGENTS.md")).expect("AGENTS.md written");
    assert!(
        guide.contains("- Deploy: `runway deploy --yes --follow`"),
        "{guide}"
    );
    assert!(
        guide.contains("- Rollback: `runway rollback [environment] --yes`"),
        "{guide}"
    );
    assert!(
        !guide.contains("`runway deploy --follow`"),
        "stale deploy example in generated template: {guide}"
    );
    assert!(
        !guide.contains("`runway rollback [environment]`"),
        "stale rollback example in generated template: {guide}"
    );
}

async fn read_http_request(stream: &mut TcpStream) -> String {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 1024];
    loop {
        let n = stream.read(&mut chunk).await.expect("read request");
        if n == 0 {
            return String::from_utf8_lossy(&buf).to_string();
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(head_end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..head_end + 4]).to_string();
            let content_length = head
                .lines()
                .find_map(|line| {
                    let lower = line.to_ascii_lowercase();
                    lower
                        .strip_prefix("content-length:")
                        .and_then(|v| v.trim().parse::<usize>().ok())
                })
                .unwrap_or(0);
            let total = head_end + 4 + content_length;
            while buf.len() < total {
                let n = stream.read(&mut chunk).await.expect("read body");
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
            }
            return String::from_utf8_lossy(&buf).to_string();
        }
    }
}

async fn read_json_line(stdout: &mut BufReader<tokio::process::ChildStdout>) -> Value {
    let mut line = String::new();
    let n = tokio::time::timeout(Duration::from_secs(10), stdout.read_line(&mut line))
        .await
        .expect("mcp serve response timeout")
        .expect("read mcp serve response");
    assert!(n > 0, "mcp serve closed stdout");
    serde_json::from_str(line.trim()).unwrap_or_else(|e| panic!("bad JSON line {line:?}: {e}"))
}

#[tokio::test]
async fn mcp_serve_failed_initialize_is_jsonrpc_error_and_does_not_store_session() {
    let scratch = Scratch::new("serve-init");
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let requests: Arc<std::sync::Mutex<Vec<String>>> = Arc::new(std::sync::Mutex::new(Vec::new()));
    let recorded = requests.clone();
    let server = tokio::spawn(async move {
        for index in 0..2 {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let request = read_http_request(&mut stream).await;
            recorded.lock().unwrap().push(request);
            let response = if index == 0 {
                let body = r#"{"error":"mcp unavailable"}"#;
                format!(
                    "HTTP/1.1 500 Internal Server Error\r\nContent-Type: application/json\r\nmcp-session-id: bogus-session\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
            } else {
                let body = r#"{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}"#;
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
            };
            stream.write_all(response.as_bytes()).await.unwrap();
            stream.flush().await.unwrap();
        }
    });

    let mut cmd = scratch.tokio_command(&["mcp", "serve"]);
    cmd.env("RUNWAY_SERVER", format!("http://{addr}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().expect("spawn mcp serve");
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());

    stdin
        .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\"}}\n")
        .await
        .unwrap();
    stdin.flush().await.unwrap();
    let first = read_json_line(&mut stdout).await;
    assert!(
        first.get("result").is_none(),
        "failed init must not be forwarded as success: {first}"
    );
    let message = first["error"]["message"].as_str().unwrap_or("");
    assert!(
        message.contains("HTTP 500"),
        "expected HTTP error message: {first}"
    );
    assert!(message.contains("mcp unavailable"), "{first}");

    stdin
        .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\",\"params\":{}}\n")
        .await
        .unwrap();
    stdin.flush().await.unwrap();
    let second = read_json_line(&mut stdout).await;
    assert_eq!(second["id"], 2);
    assert!(second["result"]["tools"].is_array(), "{second}");
    drop(stdin);
    let _ = child.kill().await;
    let _ = child.wait().await;

    tokio::time::timeout(Duration::from_secs(5), server)
        .await
        .expect("mock server timeout")
        .expect("mock server task");
    let reqs = requests.lock().unwrap();
    assert_eq!(reqs.len(), 2, "expected initialize and follow-up request");
    let second_req = reqs[1].to_ascii_lowercase();
    assert!(
        !second_req.contains("mcp-session-id"),
        "failed initialize must not store response session header: {}",
        reqs[1]
    );
    assert!(
        !second_req.contains("mcp-protocol-version"),
        "failed initialize must not store negotiated protocol: {}",
        reqs[1]
    );
}
