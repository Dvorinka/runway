//! DB-backed HTTP regression tests for private ETag cache isolation and
//! project-scoped API key enforcement.
//!
//! Requires `RUNWAY_TEST_DATABASE_URL` (or `TEST_DATABASE_URL`) pointing at
//! a disposable Postgres database. CI provides one; locally use a scratch
//! database under `~/.cache/runway-phase2-work/`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::http::{HeaderMap, StatusCode};
use runway_api::state::{AppState, EtagCache, PreviewCache};
use runway_core::crypto::Crypto;
use runway_core::events::EventBus;
use runway_core::github::GithubService;
use runway_core::logs::LogStore;
use runway_core::models::ApiKey;
use runway_core::Settings;
use serde_json::{json, Value};

fn test_database_url() -> String {
    std::env::var("RUNWAY_TEST_DATABASE_URL")
        .or_else(|_| std::env::var("TEST_DATABASE_URL"))
        .expect(
            "set RUNWAY_TEST_DATABASE_URL to a disposable Postgres database \
             (never the production or shared rwqa database)",
        )
}

async fn test_state() -> (AppState, Settings) {
    let db_url = test_database_url();
    std::env::set_var("APP_HOSTNAME", "runway.test");
    std::env::set_var("DEPLOY_DOMAIN", "deploy.test");
    std::env::set_var("DATABASE_URL", &db_url);
    std::env::set_var("SECRET_KEY", "scope-isolation-test-secret");
    std::env::set_var("ENCRYPTION_KEY", "scope-isolation-encryption-key");
    std::env::set_var("DISABLE_TLS", "true");
    std::env::set_var("RUNWAY_ENV", "development");
    let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
    let data_dir = format!("{home}/.cache/runway-phase2-work/test-data");
    let _ = std::fs::create_dir_all(&data_dir);
    std::env::set_var("DATA_DIR", &data_dir);

    let settings = Settings::from_env().expect("test settings");
    let db = runway_core::db::connect(&settings).await.expect("db connect");
    runway_core::db::migrate(&db).await.expect("migrations");
    let crypto = Crypto::new(&settings.encryption_key).expect("crypto");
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

async fn seed_project_and_deployments(state: &AppState) -> (i64, String, String) {
    let tag = runway_core::slugify::token_hex(5);
    let user_id: i64 = sqlx::query_scalar(
        "INSERT INTO \"user\" (email, username, email_verified) VALUES ($1,$2,true) RETURNING id",
    )
    .bind(format!("scope-{tag}@runway.test"))
    .bind(format!("scope-{tag}"))
    .fetch_one(&state.db)
    .await
    .unwrap();
    let team_id = format!("t_{tag}");
    sqlx::query("INSERT INTO team (id, name, created_by_user_id) VALUES ($1,$2,$3)")
        .bind(&team_id)
        .bind(format!("scope team {tag}"))
        .bind(user_id)
        .execute(&state.db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO team_member (team_id, user_id, role) VALUES ($1,$2,'owner')")
        .bind(&team_id)
        .bind(user_id)
        .execute(&state.db)
        .await
        .unwrap();
    let project_a = format!("pa_{tag}");
    let project_b = format!("pb_{tag}");
    for (id, name) in [(&project_a, "Project A"), (&project_b, "Project B")] {
        sqlx::query(
            "INSERT INTO project (id, team_id, name, slug, repo_provider, repo_full_name,
                                  repo_branch, status, created_by_user_id)
             VALUES ($1,$2,$3,$1,'upload',$1,'main','active',$4)",
        )
        .bind(id)
        .bind(&team_id)
        .bind(format!("{name} {}", &id[3..]))
        .bind(user_id)
        .execute(&state.db)
        .await
        .expect("project insert");
        sqlx::query(
            "INSERT INTO deployment (id, project_id, repo_id, repo_full_name, environment_id,
                                     branch, commit_sha, status, conclusion, created_by_user_id)
             VALUES ($1,$2,1,'upload/site','prod','main',
                     '0000000000000000000000000000000000000000','completed','succeeded',$3)",
        )
        .bind(format!("d{}", &id[1..]))
        .bind(id)
        .bind(user_id)
        .execute(&state.db)
        .await
        .expect("deployment insert");
        sqlx::query(
            "INSERT INTO notification (user_id, team_id, project_id, type, title, body)
             VALUES ($1,$2,$3,'deploy','Deploy finished','{}')",
        )
        .bind(user_id)
        .bind(&team_id)
        .bind(id)
        .execute(&state.db)
        .await
        .expect("notification insert");
    }
    (user_id, project_a, project_b)
}

async fn scoped_key(state: &AppState, user_id: i64, project_id: &str) -> String {
    let (raw, hash) = ApiKey::generate();
    sqlx::query(
        "INSERT INTO api_key (id, user_id, name, token, project_id, scopes)
         VALUES ($1,$2,'scoped',$3,$4,$5)",
    )
    .bind(runway_core::slugify::token_hex(8))
    .bind(user_id)
    .bind(&hash)
    .bind(project_id)
    .bind(json!(["read"]))
    .execute(&state.db)
    .await
    .unwrap();
    raw
}

#[tokio::test]
async fn scoped_key_cannot_read_session_cached_other_project_data() {
    let (state, settings) = test_state().await;
    let (user_id, project_a, project_b) = seed_project_and_deployments(&state).await;
    let key_a = scoped_key(&state, user_id, &project_a).await;
    let key_b = scoped_key(&state, user_id, &project_b).await;
    let cookie = format!(
        "{}={}",
        settings.session_cookie,
        runway_api::auth::mint_session(&settings.secret_key, user_id, 3600).unwrap()
    );

    let app = runway_api::router(state);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let base = format!("http://{addr}");

    async fn get(
        client: &reqwest::Client,
        url: &str,
        auth: &str,
    ) -> (StatusCode, HeaderMap, Value, String) {
        let req = if let Some(cookie) = auth.strip_prefix("Cookie: ") {
            client.get(url).header("cookie", cookie)
        } else {
            client.get(url).header("authorization", auth)
        };
        let resp = req.send().await.unwrap();
        let status = resp.status();
        let headers = resp.headers().clone();
        let token = headers
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let text = resp.text().await.unwrap();
        let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        (status, headers, body, token)
    }

    // 1. The cookie session populates the private ETag cache with both projects.
    let session_auth = format!("Cookie: {cookie}");
    let (st, hdrs, projects, session_etag) =
        get(&client, &format!("{base}/api/v1/projects"), &session_auth).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        hdrs.get("vary").and_then(|v| v.to_str().ok()),
        Some("Cookie, Authorization")
    );
    let names = |body: &Value| -> Vec<String> {
        body["projects"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["id"].as_str().unwrap().to_string())
            .collect()
    };
    let session_projects = names(&projects);
    assert!(session_projects.contains(&project_a));
    assert!(session_projects.contains(&project_b));

    let (_, _, session_deps, _) = get(
        &client,
        &format!("{base}/api/v1/deployments"),
        &session_auth,
    )
    .await;
    let dep_projects: Vec<String> = session_deps["deployments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["project_id"].as_str().unwrap().to_string())
        .collect();
    assert!(dep_projects.contains(&project_a));
    assert!(dep_projects.contains(&project_b));

    let (_, _, session_notifs, _) = get(
        &client,
        &format!("{base}/api/v1/notifications"),
        &session_auth,
    )
    .await;
    let notif_projects: Vec<String> = session_notifs["notifications"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["project_id"].as_str().unwrap().to_string())
        .collect();
    assert!(notif_projects.contains(&project_a));
    assert!(notif_projects.contains(&project_b));

    // 2. Project-A-scoped key must never receive project B from any cache.
    let auth_a = format!("Bearer {key_a}");
    let (st, hdrs_a, projects_a, etag_a) =
        get(&client, &format!("{base}/api/v1/projects"), &auth_a).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        hdrs_a.get("vary").and_then(|v| v.to_str().ok()),
        Some("Cookie, Authorization")
    );
    assert_eq!(names(&projects_a), vec![project_a.clone()]);
    assert_ne!(etag_a, session_etag);

    let (st, _, deps_a, _) = get(
        &client,
        &format!("{base}/api/v1/deployments"),
        &auth_a,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let dep_a_projects: Vec<String> = deps_a["deployments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["project_id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(dep_a_projects, vec![project_a.clone()]);

    let (st, _, notifs_a, _) = get(
        &client,
        &format!("{base}/api/v1/notifications"),
        &auth_a,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let notif_a_projects: Vec<String> = notifs_a["notifications"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["project_id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(notif_a_projects, vec![project_a.clone()]);

    // 3. Project-B-scoped key reads only B, and the session still reads both.
    let auth_b = format!("Bearer {key_b}");
    let (_, _, projects_b, _) =
        get(&client, &format!("{base}/api/v1/projects"), &auth_b).await;
    assert_eq!(names(&projects_b), vec![project_b.clone()]);

    let (_, _, session_again, session_etag_2) =
        get(&client, &format!("{base}/api/v1/projects"), &session_auth).await;
    assert_eq!(names(&session_again), session_projects);
    assert_eq!(session_etag_2, session_etag);

    // 4. A scoped read-only key is refused direct access to project B and writes.
    let direct_b = client
        .get(format!("{base}/api/v1/projects/{project_b}"))
        .header("authorization", &auth_a)
        .send()
        .await
        .unwrap();
    assert_eq!(direct_b.status(), StatusCode::FORBIDDEN);

    let write = client
        .patch(format!("{base}/api/v1/projects/{project_a}"))
        .header("authorization", &auth_a)
        .json(&json!({ "name": "renamed" }))
        .send()
        .await
        .unwrap();
    assert_eq!(write.status(), StatusCode::FORBIDDEN);

    let deploy = client
        .post(format!("{base}/api/v1/projects/{project_a}/deployments"))
        .header("authorization", &auth_a)
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(deploy.status(), StatusCode::FORBIDDEN);

    server.abort();
}
