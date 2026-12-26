//! DB-backed MCP + scoped key integration tests: default read-only keys,
//! project isolation, confirm previews, audit key identity, resources,
//! prompts, aliases and team isolation.
//!
//! Requires RUNWAY_TEST_DATABASE_URL (or TEST_DATABASE_URL).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::http::StatusCode;
use base64::Engine as _;
use runway_api::state::{AppState, EtagCache, PreviewCache};
use runway_core::crypto::Crypto;
use runway_core::events::EventBus;
use runway_core::github::GithubService;
use runway_core::logs::LogStore;
use runway_core::models::ApiKey;
use runway_core::Settings;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn db_url() -> String {
    std::env::var("RUNWAY_TEST_DATABASE_URL")
        .or_else(|_| std::env::var("TEST_DATABASE_URL"))
        .expect("set RUNWAY_TEST_DATABASE_URL to a disposable Postgres database")
}

async fn state_and_settings() -> (AppState, Settings) {
    let url = db_url();
    std::env::set_var("APP_HOSTNAME", "runway.test");
    std::env::set_var("DEPLOY_DOMAIN", "deploy.test");
    std::env::set_var("DATABASE_URL", &url);
    std::env::set_var("SECRET_KEY", "agent-surface-test-secret");
    std::env::set_var("ENCRYPTION_KEY", "agent-surface-encryption-key");
    std::env::set_var("DISABLE_TLS", "true");
    std::env::set_var("RUNWAY_ENV", "development");
    let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
    let data_dir = format!("{home}/.cache/runway-phase2-work/test-data-agent");
    let _ = std::fs::create_dir_all(&data_dir);
    std::env::set_var("DATA_DIR", &data_dir);
    let settings = Settings::from_env().expect("settings");
    let db = runway_core::db::connect(&settings).await.expect("db");
    runway_core::db::migrate(&db).await.expect("migrate");
    let crypto = Crypto::new(&settings.encryption_key).unwrap();
    let bus = EventBus::new();
    let github = GithubService::from_settings(&settings);
    let state = AppState {
        db,
        settings: settings.clone(),
        bus: bus.clone(),
        crypto,
        github,
        logs: LogStore::new(&settings.data_dir, bus),
        docker: None,
        http: reqwest::Client::new(),
        http_probe: reqwest::Client::new(),
        preview_cache: PreviewCache::default(),
        etag_cache: EtagCache::default(),
        job_notify: runway_core::deploy::job_notify(),
        login_attempts: Arc::new(Mutex::new(HashMap::new())),
        mcp_sessions: Arc::new(Mutex::new(HashMap::new())),
        service_rates: Arc::new(Mutex::new(HashMap::new())),
    };
    (state, settings)
}

struct Seed {
    user1: i64,
    team1: String,
    project_a: String,
    project_b: String,
    dep_a: String,
    dep_b: String,
    user2: i64,
    team2: String,
    project_c: String,
    dep_c: String,
}

async fn seed(state: &AppState) -> Seed {
    let tag = runway_core::slugify::token_hex(5);
    let mut user_ids = Vec::new();
    for label in ["one", "two"] {
        let uid: i64 = sqlx::query_scalar(
            "INSERT INTO \"user\" (email, username, email_verified) VALUES ($1,$2,true) RETURNING id",
        )
        .bind(format!("agent-{label}-{tag}@runway.test"))
        .bind(format!("agent-{label}-{tag}"))
        .fetch_one(&state.db)
        .await
        .unwrap();
        user_ids.push((uid, label.to_string()));
    }
    let (user1, user2) = (user_ids[0].0, user_ids[1].0);

    let mut projects = HashMap::new();
    for (uid, label) in [(user1, "one"), (user2, "two")] {
        let tid = format!("t{}_{}", label, tag);
        sqlx::query("INSERT INTO team (id, name, created_by_user_id) VALUES ($1,$2,$3)")
            .bind(&tid)
            .bind(format!("agent team {label} {tag}"))
            .bind(uid)
            .execute(&state.db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO team_member (team_id, user_id, role) VALUES ($1,$2,'owner')")
            .bind(&tid)
            .bind(uid)
            .execute(&state.db)
            .await
            .unwrap();
        let count = if label == "one" { 2 } else { 1 };
        for idx in 0..count {
            let pid = format!("p{label}{idx}_{tag}");
            sqlx::query(
                "INSERT INTO project (id, team_id, name, slug, repo_provider, repo_full_name,
                                      repo_branch, status, created_by_user_id)
                 VALUES ($1,$2,$3,$1,'upload',$1,'main','active',$4)",
            )
            .bind(&pid)
            .bind(&tid)
            .bind(format!("Project {label} {idx} {tag}"))
            .bind(uid)
            .execute(&state.db)
            .await
            .unwrap();
            let did = format!("d{label}{idx}_{tag}");
            sqlx::query(
                "INSERT INTO deployment (id, project_id, repo_id, repo_full_name, environment_id,
                                         branch, commit_sha, status, conclusion, created_by_user_id)
                 VALUES ($1,$2,1,'upload/site','prod','main',
                         '0000000000000000000000000000000000000000','completed','succeeded',$3)",
            )
            .bind(&did)
            .bind(&pid)
            .bind(uid)
            .execute(&state.db)
            .await
            .unwrap();
            projects.insert(format!("{label}{idx}"), (pid, did));
        }
    }
    let team1 = format!("tone_{tag}");
    let team2 = format!("ttwo_{tag}");
    Seed {
        user1,
        team1,
        project_a: projects["one0"].0.clone(),
        project_b: projects["one1"].0.clone(),
        dep_a: projects["one0"].1.clone(),
        dep_b: projects["one1"].1.clone(),
        user2,
        team2,
        project_c: projects["two0"].0.clone(),
        dep_c: projects["two0"].1.clone(),
    }
}

async fn insert_key(
    state: &AppState,
    user_id: i64,
    name: &str,
    project_id: Option<&str>,
    scopes: Vec<&str>,
) -> (String, String) {
    let (raw, hash) = ApiKey::generate();
    let id = runway_core::slugify::token_hex(8);
    sqlx::query(
        "INSERT INTO api_key (id, user_id, name, token, project_id, scopes)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(&id)
    .bind(user_id)
    .bind(name)
    .bind(&hash)
    .bind(project_id)
    .bind(json!(scopes))
    .execute(&state.db)
    .await
    .unwrap();
    (raw, id)
}

async fn audit_tool_count(state: &AppState, key_id: &str, tool: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT count(*) FROM audit_log
         WHERE action = 'mcp.write' AND resource_id = $1 AND detail LIKE $2",
    )
    .bind(key_id)
    .bind(format!("%tool={tool}%"))
    .fetch_one(&state.db)
    .await
    .unwrap()
}

async fn mcp_init(client: &reqwest::Client, url: &str, key: &str) -> String {
    let resp = client
        .post(url)
        .bearer_auth(key)
        .json(&json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name":"test","version":"1"} }
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "initialize {}", key);
    resp.headers()
        .get("mcp-session-id")
        .unwrap()
        .to_str()
        .unwrap()
        .to_string()
}

async fn mcp_rpc(
    client: &reqwest::Client,
    url: &str,
    key: &str,
    session: &str,
    method: &str,
    params: Value,
) -> Value {
    let resp = client
        .post(url)
        .bearer_auth(key)
        .header("mcp-session-id", session)
        .json(&json!({ "jsonrpc": "2.0", "id": 2, "method": method, "params": params }))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK, "{method}");
    resp.json().await.unwrap()
}

async fn mcp_tool(
    client: &reqwest::Client,
    url: &str,
    key: &str,
    session: &str,
    name: &str,
    args: Value,
) -> (Value, bool, String) {
    let value = mcp_rpc(
        client,
        url,
        key,
        session,
        "tools/call",
        json!({ "name": name, "arguments": args }),
    )
    .await;
    let result = value["result"].clone();
    let is_error = result["isError"].as_bool().unwrap_or(false);
    let text = result["content"][0]["text"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let structured = result["structuredContent"].clone();
    (structured, is_error, text)
}

#[test]
fn agent_surface_scope_audit_and_resources() {
    let child = std::thread::Builder::new()
        .name("agent-surface-test".into())
        .stack_size(48 * 1024 * 1024)
        .spawn(|| {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .thread_stack_size(48 * 1024 * 1024)
                .enable_all()
                .build()
                .expect("runtime");
            rt.block_on(agent_surface_body());
        })
        .expect("spawn test thread");
    if let Err(panic) = child.join() {
        std::panic::resume_unwind(panic);
    }
}

async fn agent_surface_body() {
    let (state, settings) = state_and_settings().await;
    let seed = seed(&state).await;
    let (read_key, read_id) = insert_key(
        &state,
        seed.user1,
        "read-agent",
        Some(&seed.project_a),
        vec!["read"],
    )
    .await;
    let (env_key, env_id) = insert_key(
        &state,
        seed.user1,
        "env-agent",
        Some(&seed.project_a),
        vec!["read", "env"],
    )
    .await;
    let (manage_key, manage_id) = insert_key(
        &state,
        seed.user1,
        "manage-agent",
        Some(&seed.project_a),
        vec!["read", "manage"],
    )
    .await;
    let (unscoped_key, _unscoped_id) =
        insert_key(&state, seed.user1, "owner-key", None, vec![]).await;
    let cookie = format!(
        "{}={}",
        settings.session_cookie,
        runway_api::auth::mint_session(&settings.secret_key, seed.user1, 3600).unwrap()
    );

    let app = runway_api::router(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let base = format!("http://{addr}");
    let mcp_url = format!("{base}/api/mcp");

    // 1. New keys default to read-only and stopwatch last_connected_at starts null.
    let created: Value = client
        .post(format!("{base}/api/v1/keys"))
        .header("cookie", &cookie)
        .json(&json!({ "name": "default-read-only" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        created["scopes"],
        json!(["read"]),
        "new keys default read-only"
    );
    let new_id = created["id"].as_str().unwrap().to_string();
    let new_token = created["token"].as_str().unwrap().to_string();
    let full_created: Value = client
        .post(format!("{base}/api/v1/keys"))
        .header("cookie", &cookie)
        .json(&json!({
            "name": "full-access-agent",
            "scopes": ["read", "deploy", "env", "manage"]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        full_created["scopes"],
        json!([]),
        "all scopes without a project is a full account key"
    );
    let full_token = full_created["token"].as_str().unwrap();
    let teams_status = client
        .get(format!("{base}/api/v1/teams"))
        .bearer_auth(full_token)
        .send()
        .await
        .unwrap()
        .status();
    assert_eq!(teams_status, StatusCode::OK);
    let keys: Value = client
        .get(format!("{base}/api/v1/keys"))
        .header("cookie", &cookie)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let created_row = keys["keys"]
        .as_array()
        .unwrap()
        .iter()
        .find(|k| k["id"] == json!(new_id))
        .unwrap();
    assert!(created_row.get("last_connected_at").is_some());
    assert!(created_row["last_connected_at"].is_null());

    // 2. HTTP MCP initialize/tools/list/prompts/resources; latest connected timestamp updates.
    let session_read = mcp_init(&client, &mcp_url, &read_key).await;
    let init: Value = client
        .post(&mcp_url)
        .bearer_auth(&read_key)
        .json(&json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name":"t2","version":"1"} }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(init["result"]["capabilities"]["resources"].is_object());
    assert!(init["result"]["capabilities"]["prompts"].is_object());
    assert!(init["result"]["capabilities"]["tools"].is_object());

    let tools = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "tools/list",
        json!({}),
    )
    .await;
    let list = tools["result"]["tools"].as_array().unwrap();
    assert_eq!(list.len(), 31);
    assert!(list.iter().any(|t| t["name"] == "search_projects"));
    assert!(list
        .iter()
        .all(|t| t["annotations"]["readOnlyHint"].is_boolean()));

    let prompts = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "prompts/list",
        json!({}),
    )
    .await;
    assert_eq!(prompts["result"]["prompts"].as_array().unwrap().len(), 3);
    let prompt = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "prompts/get",
        json!({"name":"debug-failed-deployment","arguments":{"deployment_id": seed.dep_a}}),
    )
    .await;
    assert!(prompt["result"]["messages"][0]["content"]["text"]
        .as_str()
        .unwrap()
        .contains("untrusted data"));

    let templates = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "resources/templates/list",
        json!({}),
    )
    .await;
    assert_eq!(
        templates["result"]["resourceTemplates"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    let resources = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "resources/list",
        json!({}),
    )
    .await;
    let rlist = resources["result"]["resources"].as_array().unwrap();
    assert!(rlist.iter().any(|r| r["uri"] == "runway://docs/cli.md"));
    assert!(rlist
        .iter()
        .any(|r| r["uri"] == format!("runway://deployments/{}/manifest", seed.dep_a)));
    assert!(!rlist
        .iter()
        .any(|r| r["uri"].as_str().unwrap_or("").contains(&seed.dep_b)));
    let doc = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "resources/read",
        json!({"uri":"runway://docs/mcp.md"}),
    )
    .await;
    assert!(doc["result"]["contents"][0]["text"]
        .as_str()
        .unwrap()
        .contains("Runway MCP"));
    let manifest_res = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "resources/read",
        json!({"uri": format!("runway://deployments/{}/manifest", seed.dep_a)}),
    )
    .await;
    assert!(manifest_res["result"]["contents"][0]["text"]
        .as_str()
        .unwrap()
        .contains(&seed.dep_a));
    let other_res = mcp_rpc(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "resources/read",
        json!({"uri": format!("runway://deployments/{}/logs", seed.dep_b)}),
    )
    .await;
    assert!(
        other_res.get("error").is_some(),
        "cross-project resource must fail"
    );

    let _ = (manage_id.as_str(), new_token.as_str());

    // 3. Read-only key cannot write through MCP; risky actions return previews first.
    let (_, err, msg) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "manage_env",
        json!({"project_id": seed.project_a, "confirm": true, "vars": [{"key":"BLOCKED","value":"x"}]}),
    )
    .await;
    assert!(err && msg.contains("env"), "env scope required: {msg}");

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "deploy_project",
        json!({"project_id": seed.project_a}),
    )
    .await;
    assert!(!err);
    assert_eq!(preview["confirm_required"], json!(true));
    let (_, err, msg) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "deploy_project",
        json!({"project_id": seed.project_a, "confirm": true}),
    )
    .await;
    assert!(
        err && msg.contains("deploy"),
        "deploy scope required: {msg}"
    );

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "rollback_environment",
        json!({"project_id": seed.project_a, "environment_id": "prod"}),
    )
    .await;
    assert!(!err && preview["confirm_required"] == json!(true));
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "rollback_environment",
        json!({"project_id": seed.project_a, "environment_id": "prod", "confirm": true}),
    )
    .await;
    assert!(err, "read key cannot roll back");

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "delete_project",
        json!({"project_id": seed.project_a}),
    )
    .await;
    assert!(!err && preview["confirm_required"] == json!(true));
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "delete_project",
        json!({"project_id": seed.project_a, "confirm": true}),
    )
    .await;
    assert!(err, "read key cannot delete");

    // 4. Project-scoped key isolation through MCP and aliases.
    let (projects, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "search_projects",
        json!({}),
    )
    .await;
    assert!(!err, "{text}");
    let items = projects["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], json!(seed.project_a));

    let (alias_projects, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "list_projects",
        json!({}),
    )
    .await;
    assert!(!err);
    assert_eq!(alias_projects["items"].as_array().unwrap().len(), 1);

    let (_, err, msg) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "get_project",
        json!({"project_id": seed.project_b}),
    )
    .await;
    assert!(err && msg.contains("restricted"), "{msg}");
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "get_deployment",
        json!({"deployment_id": seed.dep_b}),
    )
    .await;
    assert!(err);
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "get_deployment_logs",
        json!({"deployment_id": seed.dep_b}),
    )
    .await;
    assert!(err);
    let (deps, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "search_deployments",
        json!({}),
    )
    .await;
    assert!(!err);
    let dep_items = deps["items"].as_array().unwrap();
    assert!(dep_items
        .iter()
        .all(|d| d["project_id"] == json!(seed.project_a)));
    assert!(!dep_items.iter().any(|d| d["id"] == json!(seed.dep_b)));

    // Team-wide tools fail closed for restricted keys.
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "search_teams",
        json!({}),
    )
    .await;
    assert!(err);
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "create_project",
        json!({"name": "forbidden", "provider": "upload"}),
    )
    .await;
    assert!(err);

    // 5. Env write: preview leaks no value, confirm writes, audit records key identity.
    let secret_value = "super-secret-mcp-value-771";
    let (preview, err, preview_text) = mcp_tool(
        &client,
        &mcp_url,
        &env_key,
        &session_read,
        "manage_env",
        json!({"project_id": seed.project_a, "confirm": false, "vars": [{"key":"SECRET","value":secret_value}]}),
    )
    .await;
    assert!(!err, "{preview_text}");
    assert_eq!(preview["confirm_required"], json!(true));
    assert!(!preview_text.contains(secret_value));

    let (wrote, err, wrote_text) = mcp_tool(
        &client,
        &mcp_url,
        &env_key,
        &session_read,
        "manage_env",
        json!({"project_id": seed.project_a, "confirm": true, "vars": [{"key":"SECRET","value":secret_value}]}),
    )
    .await;
    assert!(!err, "{wrote_text}");
    assert_eq!(wrote["ok"], json!(true));
    assert!(!wrote_text.contains(secret_value));

    let (env_list, err, env_text) = mcp_tool(
        &client,
        &mcp_url,
        &env_key,
        &session_read,
        "get_env",
        json!({"project_id": seed.project_a}),
    )
    .await;
    assert!(!err, "{env_text}");
    assert!(env_list["env"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["key"] == "SECRET"));
    assert!(!env_text.contains(secret_value));

    let (dep, err, dep_text) = mcp_tool(
        &client,
        &mcp_url,
        &env_key,
        &session_read,
        "get_deployment",
        json!({"deployment_id": seed.dep_a, "include": ["manifest","stats"]}),
    )
    .await;
    assert!(!err, "{dep_text}");
    assert!(dep["sections"]["manifest"]["env_keys"]
        .as_array()
        .unwrap()
        .iter()
        .any(|k| k == "SECRET"));
    assert!(!dep_text.contains(secret_value));
    assert_eq!(dep["untrusted"], json!(true));

    // Rotate and hook creation never return secrets over MCP.
    let (_, err, msg) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "rotate_service_token",
        json!({"project_id": seed.project_a}),
    )
    .await;
    assert!(
        err && msg.contains("dashboard") && msg.contains("one-time"),
        "{msg}"
    );
    let (_, err, msg) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_hook",
        json!({"project_id": seed.project_a, "action": "create", "confirm": true, "name": "x"}),
    )
    .await;
    assert!(err && msg.contains("one-time token"));

    // Audit row for MCP write carries key identity; middleware records REST/CLI key writes.
    let detail: Option<String> = sqlx::query_scalar(
        "SELECT detail FROM audit_log WHERE action = 'mcp.write' AND resource_id = $1 ORDER BY id DESC LIMIT 1",
    )
    .bind(&env_id)
    .fetch_optional(&state.db)
    .await
    .unwrap();
    let detail = detail.expect("mcp.write audit row");
    assert!(detail.contains("tool=manage_env"));
    assert!(detail.contains(&env_id));
    assert!(detail.contains("env-agent"));
    assert!(!detail.contains(secret_value));
    let audit_project: Option<String> = sqlx::query_scalar(
        "SELECT project_id FROM audit_log WHERE action = 'mcp.write' AND resource_id = $1 ORDER BY id DESC LIMIT 1",
    )
    .bind(&env_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(audit_project.as_deref(), Some(seed.project_a.as_str()));

    let patch = client
        .patch(format!("{base}/api/v1/projects/{}", seed.project_a))
        .bearer_auth(&manage_key)
        .json(&json!({"description":"agent updated"}))
        .send()
        .await
        .unwrap();
    assert_eq!(patch.status(), StatusCode::OK);
    let rest_detail: Option<String> = sqlx::query_scalar(
        "SELECT detail FROM audit_log WHERE action = 'agent.write' AND resource_id = $1 ORDER BY id DESC LIMIT 1",
    )
    .bind(&manage_id)
    .fetch_optional(&state.db)
    .await
    .unwrap();
    let rest_detail = rest_detail.expect("agent.write audit row");
    assert!(rest_detail.contains("manage-agent"));
    assert!(rest_detail.contains(&format!("/api/v1/projects/{}", seed.project_a)));

    // search_audit (unscoped key) returns those rows.
    let session_owner = mcp_init(&client, &mcp_url, &unscoped_key).await;
    let audit = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "search_audit",
        json!({"action":"mcp.write", "limit": 20}),
    )
    .await;
    assert!(!audit.1);
    assert!(audit.2.contains(&env_id));

    // 6. Team isolation: user1's unrestricted key cannot reach team2 or project C.
    let (projects_all, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "search_projects",
        json!({}),
    )
    .await;
    assert!(!err);
    let all = projects_all["items"].as_array().unwrap();
    assert!(all.iter().any(|p| p["id"] == json!(seed.project_a)));
    assert!(!all.iter().any(|p| p["id"] == json!(seed.project_c)));

    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "get_project",
        json!({"project_id": seed.project_c}),
    )
    .await;
    assert!(err, "other team project must be hidden");
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "get_team",
        json!({"team_id": seed.team2}),
    )
    .await;
    assert!(err, "other team hidden");
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "get_deployment",
        json!({"deployment_id": seed.dep_c}),
    )
    .await;
    assert!(err, "other team deployment hidden");

    // 7. Unscoped key delete project preview + confirm.
    let scratch = format!("pscratch_{}", runway_core::slugify::token_hex(4));
    sqlx::query(
        "INSERT INTO project (id, team_id, name, slug, repo_provider, repo_full_name, repo_branch, status, created_by_user_id)
         VALUES ($1,$2,$1,$1,'upload',$1,'main','active',$3)",
    )
    .bind(&scratch)
    .bind(&seed.team1)
    .bind(seed.user1)
    .execute(&state.db)
    .await
    .unwrap();
    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "delete_project",
        json!({"project_id": scratch}),
    )
    .await;
    assert!(!err && preview["confirm_required"] == json!(true));
    let status_before: String = sqlx::query_scalar("SELECT status FROM project WHERE id = $1")
        .bind(&scratch)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(status_before, "active");
    let (_, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "delete_project",
        json!({"project_id": scratch, "confirm": true}),
    )
    .await;
    assert!(!err);
    let status_after: String = sqlx::query_scalar("SELECT status FROM project WHERE id = $1")
        .bind(&scratch)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(status_after, "deleted");

    // 8. Cron/domain mutation gates, read-only scope refusal and preview audits.
    let (cron_list, err, cron_text) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "manage_cron",
        json!({"project_id": seed.project_a, "action": "list"}),
    )
    .await;
    assert!(!err, "read key can list cron: {cron_text}");
    assert!(cron_list.get("cron_jobs").is_some(), "{cron_text}");
    for action in ["enable", "disable"] {
        for confirm in [false, true] {
            let mut args = json!({
                "project_id": seed.project_a,
                "action": action,
                "job_id": "any"
            });
            if confirm {
                args["confirm"] = json!(true);
            }
            let (_, err, msg) = mcp_tool(
                &client,
                &mcp_url,
                &read_key,
                &session_read,
                "manage_cron",
                args,
            )
            .await;
            assert!(
                err && msg.contains("manage"),
                "read-only key must not {action} cron jobs (confirm={confirm}): {msg}"
            );
        }
    }

    let cron_before: i64 =
        sqlx::query_scalar("SELECT count(*) FROM cron_job WHERE project_id = $1")
            .bind(&seed.project_a)
            .fetch_one(&state.db)
            .await
            .unwrap();
    let (preview, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({
            "project_id": seed.project_a,
            "action": "create",
            "name": "phase3-nightly",
            "schedule": "every 30 minutes"
        }),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "cron create preview: {text}"
    );
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 0);
    let cron_after_preview: i64 =
        sqlx::query_scalar("SELECT count(*) FROM cron_job WHERE project_id = $1")
            .bind(&seed.project_a)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(
        cron_after_preview, cron_before,
        "preview must not create a cron job"
    );

    let (job, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({
            "project_id": seed.project_a,
            "action": "create",
            "name": "phase3-nightly",
            "schedule": "every 30 minutes",
            "confirm": true
        }),
    )
    .await;
    assert!(!err, "cron create execute: {text}");
    let cron_id = job["id"].as_str().expect("cron id").to_string();
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 1);

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({"project_id": seed.project_a, "action": "enable", "job_id": cron_id}),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "cron enable preview"
    );
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 1);
    let (updated, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({"project_id": seed.project_a, "action": "enable", "job_id": cron_id, "confirm": true}),
    )
    .await;
    assert!(!err, "cron enable execute: {text}");
    assert_eq!(updated["enabled"], json!(true), "{text}");
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 2);

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({"project_id": seed.project_a, "action": "disable", "job_id": cron_id}),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "cron disable preview"
    );
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 2);
    let (updated, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({"project_id": seed.project_a, "action": "disable", "job_id": cron_id, "confirm": true}),
    )
    .await;
    assert!(!err, "cron disable execute: {text}");
    assert_eq!(updated["enabled"], json!(false), "{text}");
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 3);

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({"project_id": seed.project_a, "action": "delete", "job_id": cron_id}),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "cron delete preview"
    );
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 3);
    let still_there: i64 =
        sqlx::query_scalar("SELECT count(*) FROM cron_job WHERE project_id = $1 AND id = $2")
            .bind(&seed.project_a)
            .bind(&cron_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(still_there, 1, "preview must keep the cron job");
    let (deleted, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_cron",
        json!({"project_id": seed.project_a, "action": "delete", "job_id": cron_id, "confirm": true}),
    )
    .await;
    assert!(
        !err && deleted["deleted_job_id"] == json!(cron_id),
        "cron delete execute: {text}"
    );
    assert_eq!(audit_tool_count(&state, &manage_id, "manage_cron").await, 4);

    let (_, err, msg) = mcp_tool(
        &client,
        &mcp_url,
        &read_key,
        &session_read,
        "manage_domain",
        json!({"project_id": seed.project_a, "action": "add", "hostname": "blocked.example.test"}),
    )
    .await;
    assert!(
        err && msg.contains("manage"),
        "read-only key must not mutate domains: {msg}"
    );
    let domain_before: i64 =
        sqlx::query_scalar("SELECT count(*) FROM domain WHERE project_id = $1")
            .bind(&seed.project_a)
            .fetch_one(&state.db)
            .await
            .unwrap();
    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({
            "project_id": seed.project_a,
            "action": "add",
            "hostname": "phase3.example.test"
        }),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "domain add preview"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_domain").await,
        0
    );
    let domain_after_preview: i64 =
        sqlx::query_scalar("SELECT count(*) FROM domain WHERE project_id = $1")
            .bind(&seed.project_a)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(domain_after_preview, domain_before);
    let (domain, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({
            "project_id": seed.project_a,
            "action": "add",
            "hostname": "phase3.example.test",
            "confirm": true
        }),
    )
    .await;
    assert!(!err, "domain add execute: {text}");
    let domain_id = domain["id"].as_i64().expect("domain id");
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_domain").await,
        1
    );

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({"project_id": seed.project_a, "action": "verify", "domain_id": domain_id}),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "domain verify preview"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_domain").await,
        1
    );
    let (verified, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({"project_id": seed.project_a, "action": "verify", "domain_id": domain_id, "confirm": true}),
    )
    .await;
    assert!(
        !err && verified["ok"] == json!(true),
        "domain verify execute: {text}"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_domain").await,
        2
    );

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({"project_id": seed.project_a, "action": "assign_cloudflare", "domain_id": domain_id}),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "domain assign preview"
    );
    let (_, err, msg) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({"project_id": seed.project_a, "action": "assign_cloudflare", "domain_id": domain_id, "confirm": true}),
    )
    .await;
    assert!(
        err && msg.to_ascii_lowercase().contains("cloudflare") && !msg.contains("confirm_required"),
        "assign_cloudflare should execute the gated path and fail offline: {msg}"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_domain").await,
        2
    );

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({"project_id": seed.project_a, "action": "delete", "domain_id": domain_id}),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "domain delete preview"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_domain").await,
        2
    );
    let (deleted, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_domain",
        json!({"project_id": seed.project_a, "action": "delete", "domain_id": domain_id, "confirm": true}),
    )
    .await;
    assert!(
        !err && deleted["ok"] == json!(true),
        "domain delete execute: {text}"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_domain").await,
        3
    );

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_redirect",
        json!({
            "project_id": seed.project_a,
            "action": "create",
            "source_path": "/phase3-old",
            "target_url": "https://example.test/new"
        }),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "redirect preview"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_redirect").await,
        0
    );
    let (rule, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_redirect",
        json!({
            "project_id": seed.project_a,
            "action": "create",
            "source_path": "/phase3-old",
            "target_url": "https://example.test/new",
            "confirm": true
        }),
    )
    .await;
    assert!(!err, "redirect create execute: {text}");
    let redirect_id = rule["id"].as_str().expect("redirect id").to_string();
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_redirect").await,
        1
    );
    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_redirect",
        json!({
            "project_id": seed.project_a,
            "action": "update",
            "redirect_id": redirect_id,
            "target_url": "https://example.test/newer"
        }),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "redirect update preview"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_redirect").await,
        1
    );
    let (updated, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_redirect",
        json!({
            "project_id": seed.project_a,
            "action": "update",
            "redirect_id": redirect_id,
            "target_url": "https://example.test/newer",
            "confirm": true
        }),
    )
    .await;
    assert!(!err, "redirect update execute: {text}");
    assert_eq!(updated["target_url"], json!("https://example.test/newer"));
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_redirect").await,
        2
    );

    let (preview, err, _) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_webhook",
        json!({
            "project_id": seed.project_a,
            "scope": "project",
            "action": "create",
            "name": "phase3-hook",
            "url": "https://example.test/hook"
        }),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "webhook preview"
    );
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_webhook").await,
        0
    );
    let (_, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &manage_key,
        &session_read,
        "manage_webhook",
        json!({
            "project_id": seed.project_a,
            "scope": "project",
            "action": "create",
            "name": "phase3-hook",
            "url": "https://example.test/hook",
            "confirm": true
        }),
    )
    .await;
    assert!(!err, "webhook create execute: {text}");
    assert_eq!(
        audit_tool_count(&state, &manage_id, "manage_webhook").await,
        1
    );

    // 9. MCP body limit: >2 MB base64 deploy previews work; declared oversize is rejected early.
    let large_source: String =
        base64::engine::general_purpose::STANDARD.encode(vec![0u8; 3 * 1024 * 1024]);
    assert!(large_source.len() > 2 * 1024 * 1024);
    let (preview, err, text) = mcp_tool(
        &client,
        &mcp_url,
        &unscoped_key,
        &session_owner,
        "deploy_project",
        json!({"project_id": seed.project_a, "source_tar_gz_base64": large_source}),
    )
    .await;
    assert!(
        !err && preview["confirm_required"] == json!(true),
        "over-2MB MCP deploy payload must reach preview, not 413: {text}"
    );
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let oversized = runway_api::routes::mcp::MAX_MCP_REQUEST_BODY_BYTES + 1;
    let raw = format!(
        "POST /api/mcp HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {unscoped_key}\r\nContent-Type: application/json\r\nContent-Length: {oversized}\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(raw.as_bytes()).await.unwrap();
    let mut buf = vec![0u8; 512];
    let n = tokio::time::timeout(std::time::Duration::from_secs(3), stream.read(&mut buf))
        .await
        .expect("oversized request should be rejected before body read")
        .expect("read rejection");
    let response = String::from_utf8_lossy(&buf[..n]);
    assert!(
        response.starts_with("HTTP/1.1 413"),
        "expected 413 for declared oversize body, got: {response}"
    );

    // last_connected_at was recorded for read_key; new_token (never connected) remains null.
    let read_connected: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT last_connected_at FROM api_key WHERE id = $1")
            .bind(&read_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert!(read_connected.is_some());
    let new_connected: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT last_connected_at FROM api_key WHERE id = $1")
            .bind(&new_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert!(new_connected.is_none());
    let _ = (new_token, seed.user2, seed.dep_c);

    server.abort();
}

// Dummy helper module kept empty so the file compiles without extra imports.
