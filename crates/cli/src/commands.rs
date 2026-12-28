//! User-facing CLI commands: login, link, deploy, logs, env, domains, open.
//! All talk to a running instance over the REST API via `client::Client`.

use std::io::{IsTerminal, Write};

use anyhow::{bail, Context};
use serde_json::{json, Value};

use crate::client::{self, Client, LinkFile};

/// `runway login` — store instance URL + API key after validating them.
pub async fn login(
    profile: Option<String>,
    server: Option<String>,
    token_stdin: bool,
    email: Option<String>,
    password: Option<String>,
) -> anyhow::Result<()> {
    let profile_name = profile.unwrap_or_else(|| "default".to_string());
    let server = match server {
        Some(s) if !s.trim().is_empty() => s.trim_end_matches('/').to_string(),
        _ => {
            if let Ok(env_server) = std::env::var("RUNWAY_SERVER") {
                if !env_server.trim().is_empty() {
                    env_server.trim_end_matches('/').to_string()
                } else if std::io::stdin().is_terminal() {
                    prompt("Instance URL (e.g. https://runway.example.com): ")?
                        .trim_end_matches('/')
                        .to_string()
                } else {
                    bail!("pass --server <url> (or set RUNWAY_SERVER)");
                }
            } else if std::io::stdin().is_terminal() {
                prompt("Instance URL (e.g. https://runway.example.com): ")?
                    .trim_end_matches('/')
                    .to_string()
            } else {
                bail!("pass --server <url> (or set RUNWAY_SERVER)");
            }
        }
    };
    if !(server.starts_with("http://") || server.starts_with("https://")) {
        bail!("server must start with http:// or https://");
    }

    let key = if token_stdin {
        use std::io::Read;
        let mut raw = String::new();
        std::io::stdin()
            .read_to_string(&mut raw)
            .context("reading token from stdin")?;
        let raw = raw.trim().to_string();
        if raw.is_empty() {
            bail!("stdin contained no token");
        }
        raw
    } else if let Some(k) = std::env::var("RUNWAY_TOKEN")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            std::env::var("RUNWAY_API_KEY")
                .ok()
                .filter(|s| !s.trim().is_empty())
        })
        .or_else(|| {
            std::env::var("RUNWAY_KEY")
                .ok()
                .filter(|s| !s.trim().is_empty())
        })
    {
        k.trim().to_string()
    } else {
        // No token supplied — email/password sign-in mints one, so a fresh
        // machine never needs the dashboard (or `bootstrap`).
        login_mint_key(&server, email, password).await?
    };
    if !key.starts_with("ak_") {
        bail!("expected an ak_ API key (run `runway bootstrap` or the dashboard)");
    }

    // Validate before persisting.
    let client = Client::new(&server, &key);
    client
        .get("/api/v1/projects")
        .await
        .context("login failed - check server URL and token")?;

    client::save_profile(&profile_name, &server, &key)?;
    println!(
        "Logged in to {server} as profile '{profile_name}' ({})",
        client::config_path().display()
    );
    Ok(())
}

/// Sign in with email + password and mint an `ak_` API key. Handles the
/// TOTP challenge when the account has 2FA enabled.
async fn login_mint_key(
    server: &str,
    email: Option<String>,
    password: Option<String>,
) -> anyhow::Result<String> {
    let email = match email {
        Some(e) if !e.trim().is_empty() => e,
        _ => prompt("Email: ")?,
    };
    let password = match password {
        Some(p) if !p.is_empty() => p,
        _ => prompt_secret("Password: ")?,
    };
    let http = reqwest::Client::new();
    let resp = http
        .post(format!("{server}/api/auth/login"))
        .json(&json!({ "email": email, "password": password }))
        .send()
        .await
        .context("login request failed")?;
    let mut cookie = first_set_cookie(&resp);
    let body: Value = resp.json().await.unwrap_or_default();
    if body["two_factor"].as_bool() == Some(true) {
        let pending = body["pending"].as_str().unwrap_or_default().to_string();
        let code = prompt("Two-factor or recovery code: ")?;
        let resp = http
            .post(format!("{server}/api/auth/totp/challenge"))
            .json(&json!({ "pending": pending, "code": code }))
            .send()
            .await
            .context("2FA challenge failed")?;
        if !resp.status().is_success() {
            bail!("invalid two-factor code");
        }
        cookie = first_set_cookie(&resp).or(cookie);
    }
    let cookie = cookie.context("no session cookie returned — check email and password")?;

    // Session → named API key. Name ties the key to this machine so the
    // dashboard's key list stays auditable.
    let host = std::env::var("HOSTNAME").unwrap_or_else(|_| "machine".into());
    let resp = http
        .post(format!("{server}/api/v1/keys"))
        .header("cookie", cookie)
        .json(&json!({
            "name": format!("cli-{host}"),
            "scopes": ["read", "deploy", "env", "manage"]
        }))
        .send()
        .await
        .context("key mint failed")?;
    if !resp.status().is_success() {
        bail!("could not mint API key ({})", resp.status());
    }
    let body: Value = resp.json().await.unwrap_or_default();
    body["token"]
        .as_str()
        .map(String::from)
        .context("no token in key response")
}

/// First `name=value` pair from a response's Set-Cookie header.
fn first_set_cookie(resp: &reqwest::Response) -> Option<String> {
    resp.headers()
        .get(reqwest::header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next().map(str::to_string))
}

fn prompt_secret(msg: &str) -> anyhow::Result<String> {
    let s = rpassword::prompt_password(msg)?;
    if s.is_empty() {
        bail!("empty input");
    }
    Ok(s)
}

/// `runway link [project-id]` — bind CWD to a project (`.runway/project.json`).
/// `runway create [name] [--preset slug]` — create an upload-based
/// project from the current directory and link it (vercel-style first run).
pub async fn create(name: Option<String>, preset: Option<String>) -> anyhow::Result<String> {
    let client = Client::from_config()?;
    let name = match name {
        Some(n) if !n.trim().is_empty() => n.trim().to_string(),
        _ => cwd_name()?,
    };
    let mut body = json!({
        "name": name,
        "provider": "upload",
        "repo_full_name": name,
    });
    if let Some(p) = preset {
        body["preset"] = json!(p);
    }
    let res = client.post("/api/v1/projects", &body).await?;
    let project_id = res["id"].as_str().context("no project id in response")?;
    let url = res["url"].as_str().unwrap_or("");
    client::save_link(&LinkFile {
        project_id: project_id.to_string(),
        project_name: Some(name.clone()),
    })?;
    println!("Created project {name} ({project_id}).");
    if !url.is_empty() {
        println!("URL: {url}");
    }
    println!("Linked this directory. Add `.runway/` to .gitignore if unwanted.");
    Ok(project_id.to_string())
}

fn cwd_name() -> anyhow::Result<String> {
    let cwd = std::env::current_dir()?;
    cwd.file_name()
        .and_then(|n| n.to_str())
        .map(str::to_string)
        .filter(|n| !n.is_empty())
        .context("cannot determine project name — pass one explicitly")
}

/// `runway whoami` — show the logged-in user and instance health.
pub async fn whoami(json_out: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let me = client.get("/api/auth/me").await?;
    let email = me["email"].as_str().unwrap_or("?");
    let username = me["username"].as_str().unwrap_or("");
    let health = client
        .get("/health")
        .await
        .ok()
        .and_then(|h| h["status"].as_str().map(String::from))
        .unwrap_or_else(|| "unreachable".to_string());
    let server = client.base_url().to_string();
    let profile = client::active_profile_name(&client::load_config());
    if json_out {
        return print_json(&serde_json::json!({
            "email": email,
            "username": username,
            "server": server,
            "profile": profile,
            "health": health,
        }));
    }
    if username.is_empty() {
        println!("{email}");
    } else {
        println!("{email} ({username})");
    }
    println!("server: {server} [{health}] (profile {profile})");
    Ok(())
}

/// `runway logout` — delete stored credentials on this machine.
pub async fn logout() -> anyhow::Result<()> {
    let path = client::config_path();
    if path.exists() {
        std::fs::remove_file(&path)?;
        println!("Logged out ({})", path.display());
    } else {
        println!("Not logged in.");
    }
    Ok(())
}

/// `runway unlink` — forget the linked project for this directory.
pub async fn unlink() -> anyhow::Result<()> {
    let path = client::link_path();
    if path.exists() {
        std::fs::remove_file(&path)?;
        println!("Unlinked this directory.");
    } else {
        println!("Directory is not linked.");
    }
    Ok(())
}

/// `runway projects` — list all projects on the instance.
pub async fn projects(json_out: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let res = client.get("/api/v1/projects").await?;
    if json_out {
        return print_json(&res);
    }
    let list = res["projects"].as_array().cloned().unwrap_or_default();
    if list.is_empty() {
        println!("No projects yet — run `runway create <name>`.");
        return Ok(());
    }
    for p in &list {
        let url = p["url"].as_str().unwrap_or("");
        println!(
            "{}  {}{}",
            p["id"].as_str().unwrap_or("?"),
            p["name"].as_str().unwrap_or("?"),
            if url.is_empty() {
                String::new()
            } else {
                // Project URLs already carry the scheme.
                format!("  {url}")
            }
        );
    }
    Ok(())
}

/// `runway status` — instance, link, project, and latest deployment state.
pub async fn status(json_out: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let server = client.base_url().to_string();
    let profile = client::active_profile_name(&client::load_config());
    let health = client
        .get("/health")
        .await
        .ok()
        .and_then(|h| h["status"].as_str().map(String::from))
        .unwrap_or_else(|| "unreachable".to_string());
    if !json_out {
        println!("server: {server} [{health}] (profile {profile})");
    }
    let Ok(link) = client::load_link() else {
        if json_out {
            return print_json(&serde_json::json!({
                "server": server, "profile": profile, "health": health, "linked": false,
            }));
        }
        println!("directory: not linked (run `runway link` or `runway create`)");
        return Ok(());
    };
    let p = client
        .get(&format!("/api/v1/projects/{}", link.project_id))
        .await?;
    let deps = client
        .get(&format!(
            "/api/v1/projects/{}/deployments?limit=1",
            link.project_id
        ))
        .await?;
    let latest = deps["deployments"]
        .as_array()
        .and_then(|a| a.first())
        .cloned();
    if json_out {
        return print_json(&serde_json::json!({
            "server": server, "profile": profile, "health": health, "linked": true,
            "project": p, "latest_deployment": latest,
        }));
    }
    println!(
        "project: {} ({})",
        p["name"].as_str().unwrap_or("?"),
        link.project_id
    );
    if let Some(url) = p["url"].as_str().filter(|u| !u.is_empty()) {
        println!("url: {url}");
    }
    if let Some(d) = latest {
        let conclusion = d["conclusion"].as_str().unwrap_or("");
        let state = if conclusion.is_empty() {
            d["status"].as_str().unwrap_or("?").to_string()
        } else {
            format!("{} ({conclusion})", d["status"].as_str().unwrap_or("?"))
        };
        println!(
            "latest: {} {state} {}",
            d["id"].as_str().unwrap_or("?"),
            d["created_at"].as_str().unwrap_or("")
        );
    } else {
        println!("latest: no deployments yet");
    }
    Ok(())
}

/// `runway redeploy [id]` — new deployment from the same source.
pub async fn redeploy(
    deployment: Option<String>,
    wait: bool,
    logs: bool,
    follow: bool,
    yes: bool,
) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let id = match deployment {
        Some(id) => id,
        None => latest_deployment(&client).await?,
    };
    crate::nouns::confirm_or_bail(
        yes,
        &format!("would redeploy deployment {id}"),
        "redeploy deployment",
    )?;
    let res = client
        .post(&format!("/api/v1/deployments/{id}/redeploy"), &json!({}))
        .await?;
    let new_id = res["id"].as_str().context("no deployment id in response")?;
    println!("Redeployed as {new_id}");
    let stream_logs = logs || follow;
    if wait || stream_logs {
        watch_deployment(&client, new_id, stream_logs, false).await?;
    } else {
        println!("Track progress with `runway deploy --wait --deployment {new_id}` or `runway logs {new_id} --follow`.");
    }
    Ok(())
}

fn is_id(s: &str) -> bool {
    s.len() == 32 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// name/slug → id, from the user's visible project list.
async fn resolve_project(client: &Client, want: &str) -> anyhow::Result<String> {
    let res = client.get("/api/v1/projects").await?;
    res["projects"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .find(|j| j["name"].as_str() == Some(want) || j["slug"].as_str() == Some(want))
        .and_then(|j| j["id"].as_str().map(String::from))
        .with_context(|| format!("no project named {want}"))
}

pub async fn link(project: Option<String>, force: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let project_id = match project {
        // Names and slugs resolve through the list — the API keys by id.
        Some(p) if !is_id(&p) => resolve_project(&client, &p).await?,
        Some(p) => p,
        None => {
            let res = client.get("/api/v1/projects").await?;
            let projects = res["projects"].as_array().cloned().unwrap_or_default();
            for p in &projects {
                println!(
                    "  {}  {}",
                    p["id"].as_str().unwrap_or("?"),
                    p["name"].as_str().unwrap_or("?")
                );
            }
            prompt("Project name or ID to link: ")?
        }
    };
    let project_id = if is_id(&project_id) {
        project_id
    } else {
        resolve_project(&client, &project_id).await?
    };
    let p = client
        .get(&format!("/api/v1/projects/{project_id}"))
        .await?;
    let name = p["name"].as_str().map(String::from);
    client::save_link(&LinkFile {
        project_id: project_id.clone(),
        project_name: name.clone(),
    })?;
    let agents_path = std::path::Path::new(".runway").join("AGENTS.md");
    if agents_path.exists() && !force {
        println!(
            "Kept existing {} (--force to refresh).",
            agents_path.display()
        );
    } else {
        if let Some(dir) = agents_path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let display = name.as_deref().unwrap_or("project");
        let base = client.base_url();
        let agents = format!(
            "# Runway project agent guide\n\n\
             Project: {display} (`{project_id}`)\n\
             Instance: {base}\n\n\
             ## Commands\n\n\
             - Deploy: `runway deploy --yes --follow` (upload source; `--dry-run` previews the plan)\n\
             - Inspect: `runway inspect --usage --json [deployment-id]`\n\
             - Logs: `runway logs --follow [deployment-id]` or `runway logs --project`\n\
             - Rollback: `runway rollback [environment] --yes`\n\
             - Promote: `runway promote <deployment-id> --diff`\n\
             - Services: `runway service` (managed KV/Blob; `runway service enable kv|blob`)\n\
             - Cron: `runway cron` (deploy or signed HTTP cron)\n\
             - Source pull: `runway source pull <deployment-id> [--out file]`\n\n\
             Docs: {base}/llms.txt, {base}/llms-full.txt, {base}/docs.json\n\
             API: {base}/api/v1/openapi.json\n\n\
             Notes: `.runway/project.json` holds the link; never commit secrets.\n"
        );
        std::fs::write(&agents_path, agents)?;
        println!("Wrote {}", agents_path.display());
    }
    println!(
        "Linked to {} ({project_id}). Add `.runway/` to .gitignore if unwanted.",
        name.as_deref().unwrap_or("project")
    );
    Ok(())
}

/// `runway deploy` — tar the current directory and upload-deploy it.
/// Returns immediately with the queued deployment id unless `--wait`,
/// `--logs`, or `--follow` is requested. Pass `--deployment <id>` to
/// re-attach without uploading.
#[allow(clippy::too_many_arguments)]
pub async fn deploy(
    wait: bool,
    logs: bool,
    follow: bool,
    deployment: Option<String>,
    dry_run: bool,
    root: Option<std::path::PathBuf>,
    json_out: bool,
    yes: bool,
) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let stream_logs = logs || follow;
    let should_wait = wait || stream_logs;

    if let Some(dep_id) = deployment {
        anyhow::ensure!(!dry_run, "--deployment cannot be combined with --dry-run");
        let started = std::time::Instant::now();
        let final_dep = watch_deployment(&client, &dep_id, stream_logs, json_out).await?;
        if json_out {
            print_json(&final_dep)?;
        } else {
            println!("done in {}s", started.elapsed().as_secs());
        }
        return Ok(());
    }

    let link = match client::load_link() {
        Ok(l) => l,
        Err(e) if std::io::stdin().is_terminal() && !json_out => {
            println!("This directory is not linked to a project yet.");
            if !confirm_yes("Create a new upload-based project from this directory?")? {
                bail!("{e} — or run `runway create <name>` first");
            }
            let def = cwd_name().unwrap_or_else(|_| "site".to_string());
            let name = prompt_default(&format!("Project name [{def}]:"), &def);
            let preset = prompt_default("Preset (static, nextjs, … — empty = auto-detect):", "");
            create(
                if name.is_empty() { None } else { Some(name) },
                if preset.is_empty() {
                    None
                } else {
                    Some(preset)
                },
            )
            .await?;
            client::load_link()?
        }
        Err(_) if !std::io::stdin().is_terminal() || json_out => {
            bail!("no linked project — run `runway link <project-id>` or `runway create <name>`");
        }
        Err(e) => bail!("{e} — run `runway create <name>` first"),
    };

    if !dry_run && !yes {
        if !std::io::stdin().is_terminal() {
            bail!("refusing to deploy without --yes (preview with `runway deploy --dry-run`)");
        }
        if !confirm_yes(&format!(
            "Deploy {} to project {}?",
            cwd_name().unwrap_or_else(|_| "this directory".into()),
            link.project_id
        ))? {
            bail!("aborted");
        }
    }

    let tarball = pack_dir(root.as_deref())?;
    if dry_run {
        let plan = client
            .upload_with_sha(
                &format!(
                    "/api/v1/projects/{}/deployments/upload?dry_run=1",
                    link.project_id
                ),
                tarball,
                None,
            )
            .await?;
        println!("{}", serde_json::to_string_pretty(&plan)?);
        return Ok(());
    }

    let upload_sha = {
        use sha2::Digest;
        let mut h = sha2::Sha256::new();
        h.update(&tarball);
        hex::encode(h.finalize())[..40].to_string()
    };

    if !json_out {
        println!(
            "Uploading {} bytes to project {} ...",
            tarball.len(),
            link.project_id
        );
    }
    let upload_path = format!("/api/v1/projects/{}/deployments/upload", link.project_id);
    let dep = match client
        .upload_with_sha(&upload_path, tarball, Some(&upload_sha))
        .await
    {
        Ok(dep) => dep,
        Err(err) if client::is_transient_error(&err) => {
            // Edge proxies (e.g. Cloudflare 504/524) can drop the response
            // after the origin already queued the deployment. Probe recent
            // project deployments for our tarball SHA before failing.
            if let Some(recovered) =
                recover_uploaded_deployment(&client, &link.project_id, &upload_sha).await
            {
                if !json_out {
                    eprintln!(
                        "Upload hit transient edge error ({err}); recovered deployment {}",
                        recovered["id"].as_str().unwrap_or("?")
                    );
                }
                recovered
            } else {
                return Err(err).context(
                    "upload interrupted by transient edge error; check `runway deployments` \
                     before retrying, or re-attach with `runway logs <id> --follow`",
                );
            }
        }
        Err(err) => return Err(err),
    };

    let dep_id = dep["id"].as_str().context("no deployment id in response")?;
    let scheme = dep["url"]
        .as_str()
        .map(scheme_of)
        .unwrap_or_else(|| scheme_of(client.base_url()));
    let url = dep["urls"]["immutable"]
        .as_str()
        .filter(|u| !u.is_empty())
        .map(|u| with_scheme(u, scheme))
        .or_else(|| dep["url"].as_str().map(str::to_string))
        .unwrap_or_default();
    let resumed = dep["resumed"].as_bool().unwrap_or(false);
    if !json_out {
        if resumed {
            println!("Deployment {dep_id} already in progress — {url}");
        } else {
            println!("Deployment {dep_id} queued — {url}");
        }
    }

    if should_wait {
        let started = std::time::Instant::now();
        let final_dep = watch_deployment(&client, dep_id, stream_logs, json_out).await?;
        if json_out {
            print_json(&final_dep)?;
        } else {
            println!("done in {}s", started.elapsed().as_secs());
        }
    } else if json_out {
        print_json(&dep)?;
    } else {
        println!(
            "Track with `runway deploy --wait --deployment {dep_id}` or stream logs with `runway logs {dep_id} --follow`."
        );
    }
    Ok(())
}

/// After a transient upload error (502/503/504/524), look up the project's
/// recent deployments for one matching `upload_sha` so the CLI can recover.
async fn recover_uploaded_deployment(
    client: &Client,
    project_id: &str,
    upload_sha: &str,
) -> Option<Value> {
    for attempt in 0..3u64 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_secs(attempt * 2)).await;
        }
        if let Ok(res) = client
            .get(&format!(
                "/api/v1/projects/{project_id}/deployments?limit=5"
            ))
            .await
        {
            if let Some(found) = res["deployments"].as_array().and_then(|arr| {
                arr.iter().find(|d| {
                    d["commit_meta"]["sha"].as_str() == Some(upload_sha)
                        || d["commit"]["sha"].as_str() == Some(upload_sha)
                })
            }) {
                return Some(found.clone());
            }
        }
    }
    None
}

/// `runway logs [deployment-id] [--follow] [--project]`.
pub async fn logs(deployment: Option<String>, follow: bool, project: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    if project {
        let link = client::load_link()?;
        let text = client
            .get_text(&format!("/api/v1/projects/{}/logs", link.project_id))
            .await?;
        for line in text.lines() {
            print_log_line(line, false);
        }
        return Ok(());
    }
    let dep_id = match deployment {
        Some(d) => d,
        None => latest_deployment(&client).await?,
    };
    let mut printed = print_logs(&client, &dep_id, 0, false).await?;
    if !follow {
        return Ok(());
    }
    let mut transient_errors = 0u32;
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        printed = print_logs(&client, &dep_id, printed, false)
            .await
            .unwrap_or(printed);
        // Terminal signal is `conclusion` — status='completed' covers
        // succeeded AND failed (devpush lifecycle semantics).
        let dep = match client.get(&format!("/api/v1/deployments/{dep_id}")).await {
            Ok(d) => {
                transient_errors = 0;
                d
            }
            Err(e) if client::is_transient_error(&e) && transient_errors < 6 => {
                transient_errors += 1;
                eprintln!(
                    "warn: transient edge error polling {dep_id} ({e}); retrying ({transient_errors}/6)..."
                );
                tokio::time::sleep(std::time::Duration::from_secs(
                    (2u64 << transient_errors.min(3)).min(16),
                ))
                .await;
                continue;
            }
            Err(e) => return Err(e),
        };
        if let Some(conclusion) = dep["conclusion"].as_str() {
            let _ = print_logs(&client, &dep_id, printed, false).await;
            println!("-- deployment concluded: {conclusion}");
            break;
        }
    }
    Ok(())
}

/// `runway audit [--team ID] [--action NAME] [--limit N] [--before ID --at TIME] [--export]`.
pub async fn audit(
    team: Option<String>,
    action: Option<String>,
    limit: Option<i64>,
    before: Option<i64>,
    at: Option<String>,
    export: bool,
    json_out: bool,
) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    if export {
        anyhow::ensure!(
            before.is_none() && at.is_none(),
            "--export cannot be combined with --before/--at"
        );
        let mut params: Vec<String> = Vec::new();
        if let Some(t) = team.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            params.push(format!("team_id={}", query_escape(t)));
        }
        if let Some(a) = action.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            params.push(format!("action={}", query_escape(a)));
        }
        if let Some(l) = limit {
            params.push(format!("limit={l}"));
        }
        if json_out {
            params.push("format=json".into());
        }
        let path = if params.is_empty() {
            "/api/v1/audit/export".to_string()
        } else {
            format!("/api/v1/audit/export?{}", params.join("&"))
        };
        if json_out {
            return print_json(&client.get(&path).await?);
        }
        print!("{}", client.get_text(&path).await?);
        return Ok(());
    }
    let limit = limit.unwrap_or(50);
    let at = at.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let cursor = match (before, at) {
        (None, None) => None,
        (Some(id), Some(at)) if id > 0 => Some((id, at)),
        (Some(id), _) if id <= 0 => anyhow::bail!("before must be a positive audit id"),
        _ => anyhow::bail!("pass --before and --at together"),
    };
    let mut path = format!("/api/v1/audit?limit={limit}");
    if let Some(t) = team.filter(|s| !s.trim().is_empty()) {
        path.push_str("&team_id=");
        path.push_str(t.trim());
    }
    if let Some(a) = action.filter(|s| !s.trim().is_empty()) {
        path.push_str("&action=");
        path.push_str(a.trim());
    }
    if let Some((id, at)) = cursor {
        path.push_str(&format!("&before_id={id}&before_at={}", query_escape(at)));
    }
    let res = client.get(&path).await?;
    if json_out {
        return print_json(&res);
    }
    let entries = res["entries"].as_array().cloned().unwrap_or_default();
    if entries.is_empty() {
        println!("No audit entries you can see.");
        return Ok(());
    }
    let last = entries.last();
    let last_id = last.and_then(|e| e["id"].as_i64());
    let last_at = last.and_then(|e| e["created_at"].as_str());
    for e in &entries {
        let when = e["created_at"].as_str().unwrap_or("");
        let action = e["action"].as_str().unwrap_or("-");
        let who = e["username"].as_str().unwrap_or("system");
        let team = e["team_name"].as_str().unwrap_or("");
        let project = e["project_name"].as_str().unwrap_or("");
        let detail = e["detail"].as_str().unwrap_or("");
        println!("{when}  {action:<20}  {who:<16}  {team}  {project}  {detail}");
    }
    if res["has_more"].as_bool() == Some(true) {
        if let (Some(id), Some(at)) = (last_id, last_at) {
            println!("-- more; runway audit --before {id} --at {at}");
        }
    }
    Ok(())
}

/// `runway deployments [--limit N]`.
pub async fn deployments(limit: usize, json_out: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let link = client::load_link()?;
    let res = client
        .get(&format!(
            "/api/v1/projects/{}/deployments?limit={limit}",
            link.project_id
        ))
        .await?;
    if json_out {
        return print_json(&res);
    }
    let deps = res["deployments"].as_array().cloned().unwrap_or_default();
    if deps.is_empty() {
        println!("No deployments yet.");
        return Ok(());
    }
    for d in deps {
        let sha = d["commit_sha"].as_str().unwrap_or("");
        let short = &sha[..sha.len().min(7)];
        let status = d["conclusion"]
            .as_str()
            .or_else(|| d["status"].as_str())
            .unwrap_or("-");
        let created = d["created_at"].as_str().unwrap_or("");
        let msg = d["commit_meta"]["message"].as_str().unwrap_or("");
        println!("{}  {:<10}  {:<19}  {}", short, status, created, msg);
    }
    Ok(())
}

/// `runway stats [deployment]` — live container resource snapshot.
pub async fn stats(deployment: Option<String>, json_out: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let dep_id = match deployment {
        Some(d) => d,
        None => latest_deployment(&client).await?,
    };
    let s = client
        .get(&format!("/api/v1/deployments/{dep_id}/stats"))
        .await?;
    if !s["running"].as_bool().unwrap_or(false) {
        if json_out {
            return print_json(&serde_json::json!({"id": dep_id, "running": false}));
        }
        println!("{} — container not running", &dep_id[..dep_id.len().min(7)]);
        return Ok(());
    }
    if json_out {
        let mut v = s.clone();
        v["id"] = serde_json::json!(dep_id);
        return print_json(&v);
    }
    println!(
        "{}  cpu {:>5.1}%  mem {} / {}  net ↓{} ↑{}  pids {}",
        &dep_id[..dep_id.len().min(7)],
        s["cpu_pct"].as_f64().unwrap_or(0.0),
        fmt_bytes(&s["mem_used"]),
        fmt_bytes(&s["mem_limit"]),
        fmt_bytes(&s["net_rx"]),
        fmt_bytes(&s["net_tx"]),
        s["pids"].as_u64().unwrap_or(0),
    );
    Ok(())
}

pub(crate) fn fmt_bytes(v: &serde_json::Value) -> String {
    let n = v.as_u64().unwrap_or(0) as f64;
    if n >= (1u64 << 30) as f64 {
        format!("{:.1} GB", n / (1u64 << 30) as f64)
    } else if n >= (1u64 << 20) as f64 {
        format!("{:.0} MB", n / (1u64 << 20) as f64)
    } else if n >= (1u64 << 10) as f64 {
        format!("{:.0} KB", n / (1u64 << 10) as f64)
    } else {
        format!("{} B", n as u64)
    }
}

/// `runway usage [--days N]` — project usage metering.
pub async fn usage(days: i64, json_out: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let link = client::load_link()?;
    let u = client
        .get(&format!(
            "/api/v1/projects/{}/usage?days={days}",
            link.project_id
        ))
        .await?;
    if json_out {
        return print_json(&u);
    }
    let secs = u["build_seconds"].as_u64().unwrap_or(0);
    let mins = secs as f64 / 60.0;
    println!(
        "{}d: {} deployments ({} ok, {} failed)  build {:.1} min  artifacts {}  images {}  bandwidth {}",
        u["days"].as_i64().unwrap_or(days),
        u["deployments"].as_u64().unwrap_or(0),
        u["succeeded"].as_u64().unwrap_or(0),
        u["failed"].as_u64().unwrap_or(0),
        mins,
        fmt_bytes(&u["artifact_bytes"]),
        fmt_bytes(&u["image_bytes"]),
        fmt_bytes(&u["bandwidth_bytes"]),
    );
    Ok(())
}

/// `runway rollback [environment]`.
pub async fn rollback(environment: String, yes: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let link = client::load_link()?;
    if !yes {
        println!(
            "would roll back environment {environment} of project {}",
            link.project_id
        );
        if !std::io::stdin().is_terminal() {
            bail!("refusing to roll back without --yes");
        }
        if !confirm_yes("Roll back now?")? {
            bail!("aborted");
        }
    }
    let res = client
        .post(
            &format!(
                "/api/v1/projects/{}/environments/{environment}/rollback",
                link.project_id
            ),
            &serde_json::json!({}),
        )
        .await?;
    let dep = res["deployment_id"].as_str().unwrap_or("?");
    println!("{environment} rolled back to deployment {dep}");
    Ok(())
}

/// `runway promote [deployment] [--environment prod] [--diff]` — point an
/// environment's alias at a deployment, or preview the key changes.
pub async fn promote(
    deployment: Option<String>,
    environment: String,
    diff: bool,
    json_out: bool,
    yes: bool,
) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let id = match deployment {
        Some(id) => id,
        None => latest_deployment(&client).await?,
    };
    if diff {
        let env = query_escape(&environment);
        let res = client
            .get(&format!(
                "/api/v1/deployments/{id}/diff?environment_id={env}"
            ))
            .await?;
        if json_out {
            return print_json(&res);
        }
        print_promotion_diff(&res);
        return Ok(());
    }
    if !yes {
        let env = query_escape(&environment);
        let preview = client
            .get(&format!(
                "/api/v1/deployments/{id}/diff?environment_id={env}"
            ))
            .await?;
        if json_out {
            print_json(&preview)?;
        } else {
            print_promotion_diff(&preview);
        }
        if !std::io::stdin().is_terminal() {
            bail!("refusing to promote without --yes (preview above)");
        }
        if !confirm_yes("Promote now?")? {
            bail!("aborted");
        }
    }
    let res = client
        .post(
            &format!("/api/v1/deployments/{id}/promote"),
            &json!({ "environment_id": &environment }),
        )
        .await?;
    if json_out {
        return print_json(&res);
    }
    let env = res["environment_id"].as_str().unwrap_or(&environment);
    let dep = res["deployment_id"].as_str().unwrap_or(&id);
    println!("{env} now serves deployment {dep}");
    Ok(())
}

pub(crate) fn query_escape(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

pub(crate) fn short_id(value: Option<&str>) -> String {
    match value {
        Some(id) if !id.is_empty() => id.chars().take(7).collect(),
        _ => "none".into(),
    }
}

fn print_key_diff(label: &str, diff: &Value) {
    let mut parts = Vec::new();
    for key in diff["added"].as_array().into_iter().flatten() {
        if let Some(key) = key.as_str() {
            parts.push(format!("+{key}"));
        }
    }
    for key in diff["removed"].as_array().into_iter().flatten() {
        if let Some(key) = key.as_str() {
            parts.push(format!("-{key}"));
        }
    }
    for key in diff["changed"].as_array().into_iter().flatten() {
        if let Some(key) = key.as_str() {
            parts.push(format!("~{key}"));
        }
    }
    if parts.is_empty() {
        println!("  {label}  no changes");
    } else {
        println!("  {label}  {}", parts.join("  "));
    }
}

pub(crate) fn print_promotion_diff(diff: &Value) {
    let env = diff["environment_id"].as_str().unwrap_or("prod");
    let alias = diff["alias"].as_str().unwrap_or("");
    let to = short_id(diff["to_deployment_id"].as_str());
    if diff["already_current"].as_bool() == Some(true) {
        println!("{env} already serves {to} ({alias})");
        return;
    }
    let from = short_id(diff["from_deployment_id"].as_str());
    println!("{env}  {alias}");
    if diff["from_deployment_id"].is_null() {
        println!("  {to} would become the first deployment");
    } else {
        println!("  {to} would replace {from}");
    }
    print_key_diff("env", &diff["env"]);
    print_key_diff("config", &diff["config"]);
    let domains: Vec<&str> = diff["domains_unchanged"]
        .as_array()
        .map(|rows| rows.iter().filter_map(|v| v.as_str()).collect())
        .unwrap_or_default();
    if !domains.is_empty() {
        println!(
            "  domains stay on the current deployment: {}",
            domains.join(", ")
        );
    }
    if diff["promotable"].as_bool() == Some(false) {
        println!("  not promotable — only a successful deployment can be promoted");
    }
}

/// `runway cancel [deployment]` — cancel a running deployment.
pub async fn cancel(deployment: Option<String>, yes: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let id = match deployment {
        Some(id) => id,
        None => latest_deployment(&client).await?,
    };
    crate::nouns::confirm_or_bail(
        yes,
        &format!("would cancel deployment {id}"),
        "cancel deployment",
    )?;
    let res = client
        .post(&format!("/api/v1/deployments/{id}/cancel"), &json!({}))
        .await?;
    let status = res["status"].as_str().unwrap_or("canceled");
    println!("Deployment {id} {status}");
    Ok(())
}

/// `runway skip [deployment]` — drop a queued deployment before it runs.
pub async fn skip(deployment: Option<String>, yes: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let id = match deployment {
        Some(id) => id,
        None => latest_deployment(&client).await?,
    };
    crate::nouns::confirm_or_bail(
        yes,
        &format!("would skip deployment {id}"),
        "skip deployment",
    )?;
    client
        .post(&format!("/api/v1/deployments/{id}/skip"), &json!({}))
        .await?;
    println!("Deployment {id} skipped");
    Ok(())
}

/// `runway env list | set K=V | unset K | pull [file] | push [file] | diff <a> <b>`.
pub async fn env(mut args: Vec<String>, environment: Option<String>) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let link = client::load_link()?;
    let base = format!("/api/v1/projects/{}/env", link.project_id);
    let json_out = strip_json_flag(&mut args);
    let yes = strip_flag(&mut args, "--yes");
    // `env set K=V --environment prod` is the natural spelling, but
    // trailing_var_arg would swallow the flag — rescue it here.
    let environment = environment.or_else(|| {
        let pos = args
            .iter()
            .position(|a| a == "--environment" || a == "-e" || a.starts_with("--environment="))?;
        if let Some((_, v)) = args[pos].split_once('=') {
            let v = v.to_string();
            args.remove(pos);
            Some(v)
        } else {
            let val = args.get(pos + 1)?.clone();
            args.drain(pos..=pos + 1);
            Some(val)
        }
    });

    match args.first().map(String::as_str) {
        None | Some("list") => {
            let res = client.get(&base).await?;
            if json_out {
                return print_json(&res);
            }
            let vars = res["env"].as_array().cloned().unwrap_or_default();
            if vars.is_empty() {
                println!("No variables — `runway env set KEY=VALUE` or `runway env push [file]`.");
                return Ok(());
            }
            for v in &vars {
                let env_tag = v["environment"]
                    .as_str()
                    .map(|e| format!(" [{e}]"))
                    .unwrap_or_default();
                println!(
                    "{}={}{}",
                    v["key"].as_str().unwrap_or(""),
                    v["value"].as_str().unwrap_or(""),
                    env_tag
                );
            }
        }
        Some("set") => {
            let spec = args.get(1).context("usage: runway env set KEY=VALUE")?;
            let (key, value) = spec
                .split_once('=')
                .context("usage: runway env set KEY=VALUE")?;
            if !yes {
                println!("would set env key {key}");
                if !std::io::stdin().is_terminal() {
                    bail!("refusing to modify env without --yes");
                }
                if !confirm_yes("Set this variable?")? {
                    bail!("aborted");
                }
            }
            client
                .patch(
                    &base,
                    &json!([{ "key": key, "value": value, "environment": environment }]),
                )
                .await?;
            println!("Set {key}");
        }
        Some("unset") | Some("rm") => {
            let keys: Vec<&String> = args.iter().skip(1).collect();
            if keys.is_empty() {
                bail!("usage: runway env unset KEY [KEY...]");
            }
            if !yes {
                println!(
                    "would unset env keys {}",
                    keys.iter()
                        .map(|s| s.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                );
                if !std::io::stdin().is_terminal() {
                    bail!("refusing to modify env without --yes");
                }
                if !confirm_yes("Unset these variables?")? {
                    bail!("aborted");
                }
            }
            for key in keys {
                client
                    .patch(
                        &base,
                        &json!([{ "key": key, "environment": environment, "delete": true }]),
                    )
                    .await?;
                println!("Unset {key}");
            }
        }
        // `runway env pull [path] [--force]` — dotenv via the project
        // export (the only read that decrypts; writer-gated like the
        // UI's export button). Defaults to `.env.local`, `-` for stdout.
        Some("pull") => {
            let path = match args.get(1).map(String::as_str) {
                Some("-") => "-",
                Some(a) if !a.starts_with('-') => a,
                _ => ".env.local",
            };
            let force = args.iter().any(|a| a == "--force" || a == "-f");
            let res = client
                .get(&format!("/api/v1/projects/{}/export", link.project_id))
                .await?;
            let mut out = String::new();
            for v in res["environment_variables"]
                .as_array()
                .cloned()
                .unwrap_or_default()
            {
                let var_env = v["environment"].as_str();
                if environment.is_some() && var_env.is_some() && var_env != environment.as_deref() {
                    continue;
                }
                let (key, value) = (
                    v["key"].as_str().unwrap_or(""),
                    v["value"].as_str().unwrap_or(""),
                );
                if value
                    .chars()
                    .any(|c| c.is_whitespace() || c == '"' || c == '#')
                {
                    out.push_str(&format!("{key}=\"{}\"\n", value.replace('"', "\\\"")));
                } else {
                    out.push_str(&format!("{key}={value}\n"));
                }
            }
            if path == "-" {
                print!("{out}");
                return Ok(());
            }
            let file = std::path::Path::new(path);
            if file.exists() && !force {
                bail!("{path} exists — pass --force to overwrite");
            }
            tokio::fs::write(file, &out).await?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o600));
            }
            println!("Wrote {path}");
        }
        // `runway env push [file]` — read a dotenv file and set each entry
        // (blank lines, `#` comments, and an optional `export ` prefix are
        // skipped; surrounding quotes are stripped).
        Some("push") => {
            let path = match args.get(1).map(String::as_str) {
                Some(a) if !a.starts_with('-') => a,
                _ => ".env.local",
            };
            let raw = tokio::fs::read_to_string(path)
                .await
                .with_context(|| format!("cannot read {path}"))?;
            let mut vars = vec![];
            for (n, line) in raw.lines().enumerate() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                let line = line.strip_prefix("export ").unwrap_or(line).trim();
                let (key, value) = line
                    .split_once('=')
                    .with_context(|| format!("{path}:{}: expected KEY=VALUE", n + 1))?;
                let key = key.trim().to_string();
                let mut value = value.trim().to_string();
                if value.len() >= 2 && value.starts_with('"') && value.ends_with('"')
                    || value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'')
                {
                    value = value[1..value.len() - 1].to_string();
                }
                anyhow::ensure!(!key.is_empty(), "{path}:{}: empty key", n + 1);
                vars.push(json!({ "key": key, "value": value, "environment": environment }));
            }
            if vars.is_empty() {
                println!("Nothing to push from {path}.");
                return Ok(());
            }
            if !yes {
                println!("would push {} key(s) from {path}", vars.len());
                if !std::io::stdin().is_terminal() {
                    bail!("refusing to modify env without --yes");
                }
                if !confirm_yes("Push these variables?")? {
                    bail!("aborted");
                }
            }
            client.patch(&base, &Value::Array(vars.clone())).await?;
            println!(
                "Pushed {} variable{} from {path}",
                vars.len(),
                if vars.len() == 1 { "" } else { "s" }
            );
        }
        // `runway env diff <a> <b>` — key-presence diff between two
        // environments. Values stay masked server-side; shared
        // (unscoped) vars count toward both sides.
        Some("diff") => {
            let (a, b) = (
                args.get(1)
                    .context("usage: runway env diff <env-a> <env-b>")?,
                args.get(2)
                    .context("usage: runway env diff <env-a> <env-b>")?,
            );
            let res = client.get(&base).await?;
            let vars = res["env"].as_array().cloned().unwrap_or_default();
            // Scopes are stored as-passed — a var may reference an env by
            // id or slug. Resolve each side to {id, slug} and match both.
            let proj = client
                .get(&format!("/api/v1/projects/{}", link.project_id))
                .await?;
            let env_aliases = |want: &str| -> Vec<String> {
                proj["environments"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|e| {
                        e["id"].as_str() == Some(want)
                            || e["slug"].as_str() == Some(want)
                            || e["name"].as_str().map(|n| n.eq_ignore_ascii_case(want))
                                == Some(true)
                    })
                    .flat_map(|e| {
                        [e["id"].as_str(), e["slug"].as_str()]
                            .into_iter()
                            .flatten()
                            .map(String::from)
                            .collect::<Vec<_>>()
                    })
                    .collect()
            };
            let keys_for = |env: &str| -> std::collections::BTreeSet<String> {
                let aliases = env_aliases(env);
                vars.iter()
                    .filter(|v| {
                        v["environment"]
                            .as_str()
                            .is_none_or(|e| e == env || aliases.iter().any(|a| a == e))
                    })
                    .filter_map(|v| v["key"].as_str().map(String::from))
                    .collect()
            };
            let (ka, kb) = (keys_for(a), keys_for(b));
            let only_a: Vec<&String> = ka.difference(&kb).collect();
            let only_b: Vec<&String> = kb.difference(&ka).collect();
            if json_out {
                return print_json(&json!({
                    "a": a, "b": b,
                    "only_in_a": only_a, "only_in_b": only_b,
                    "shared": ka.intersection(&kb).count(),
                }));
            }
            if only_a.is_empty() && only_b.is_empty() {
                println!("{a} and {b} have identical keys ({} shared).", ka.len());
                return Ok(());
            }
            for k in &only_a {
                println!("only in {a}: {k}");
            }
            for k in &only_b {
                println!("only in {b}: {k}");
            }
        }
        Some(other) => bail!("unknown env action '{other}' — list|set|unset|pull|push|diff"),
    }
    Ok(())
}

/// `runway domains list | add <host> | remove <host> | assign-cf <host>`.
pub async fn domains(mut args: Vec<String>) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let link = client::load_link()?;
    let base = format!("/api/v1/projects/{}/domains", link.project_id);
    let json_out = strip_json_flag(&mut args);

    let find_id = |hostname: &str, list: &[Value]| -> anyhow::Result<i64> {
        list.iter()
            .find(|d| d["hostname"].as_str() == Some(hostname))
            .and_then(|d| d["id"].as_i64())
            .context("domain not found on project")
    };

    match args.first().map(String::as_str) {
        None | Some("list") => {
            let res = client.get(&base).await?;
            if json_out {
                return print_json(&res);
            }
            for d in res["domains"].as_array().cloned().unwrap_or_default() {
                println!(
                    "  {:<40} {} [{}]",
                    d["hostname"].as_str().unwrap_or(""),
                    d["type"].as_str().unwrap_or("route"),
                    if d["cloudflare_record_id"].is_null() {
                        "manual"
                    } else {
                        "cloudflare"
                    },
                );
            }
        }
        Some("add") => {
            let host = args
                .get(1)
                .context("usage: runway domains add <hostname>")?;
            client.post(&base, &json!({ "hostname": host })).await?;
            println!("Added {host}");
        }
        Some("remove") | Some("rm") => {
            let yes = strip_flag(&mut args, "--yes");
            let host = args
                .get(1)
                .context("usage: runway domains remove <hostname> [--yes]")?;
            let res = client.get(&base).await?;
            let id = find_id(
                host,
                res["domains"].as_array().map(Vec::as_slice).unwrap_or(&[]),
            )?;
            confirm_danger(host, "remove domain", yes)?;
            delete_confirmed(&client, &format!("{base}/{id}"), "remove domain", yes).await?;
            println!("Removed {host}");
        }
        Some("verify") => {
            let host = args
                .get(1)
                .context("usage: runway domains verify <hostname>")?;
            let res = client.get(&base).await?;
            let id = find_id(
                host,
                res["domains"].as_array().map(Vec::as_slice).unwrap_or(&[]),
            )?;
            client
                .post(&format!("{base}/{id}/verify"), &json!({}))
                .await?;
            println!("Verified {host}");
        }
        Some("assign-cf") | Some("cloudflare") => {
            let host = args
                .get(1)
                .context("usage: runway domains assign-cf <hostname>")?;
            let res = client.get(&base).await?;
            let id = find_id(
                host,
                res["domains"].as_array().map(Vec::as_slice).unwrap_or(&[]),
            )?;
            client
                .post(&format!("{base}/{id}/assign-cloudflare"), &json!({}))
                .await?;
            println!("Assigned {host} via Cloudflare");
        }
        Some(other) => bail!("unknown domains action '{other}' — list|add|remove|assign-cf"),
    }
    Ok(())
}

/// `runway cron` — scheduled deployments on the linked project.
///   cron [list|ls]                                list jobs
///   cron add <name> --schedule <s> [--branch B] [--env ID]
///   cron enable|disable <id|name>
///   cron rm <id|name> [--yes]
pub async fn cron(mut args: Vec<String>) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let link = client::load_link()?;
    let base = format!("/api/v1/projects/{}/cron", link.project_id);
    let json_out = strip_json_flag(&mut args);

    let find_job = |want: &str, jobs: &[Value]| -> anyhow::Result<String> {
        jobs.iter()
            .find(|j| j["id"].as_str() == Some(want) || j["name"].as_str() == Some(want))
            .and_then(|j| j["id"].as_str().map(str::to_string))
            .context("cron job not found on project")
    };
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = cron_jobs(&client, &base).await?;
            if json_out {
                return print_json(&json!({ "cron_jobs": res }));
            }
            if res.is_empty() {
                println!("No cron jobs — `runway cron add <name> --schedule 'every 30 minutes'`.");
                return Ok(());
            }
            for j in &res {
                println!(
                    "  {:<24} {:<22} {} [{}] next {}",
                    j["name"].as_str().unwrap_or(""),
                    j["schedule"].as_str().unwrap_or(""),
                    j["branch"].as_str().unwrap_or("main"),
                    if j["enabled"].as_bool() == Some(true) {
                        "on"
                    } else {
                        "off"
                    },
                    j["next_run_at"].as_str().unwrap_or("-"),
                );
            }
        }
        Some("add") => {
            let schedule = take_value(&mut args, "--schedule");
            let branch = take_value(&mut args, "--branch");
            let environment_id =
                take_value(&mut args, "--env").or_else(|| take_value(&mut args, "--environment"));
            let kind = take_value(&mut args, "--kind");
            let http_path =
                take_value(&mut args, "--path").or_else(|| take_value(&mut args, "--http-path"));
            let http_method = take_value(&mut args, "--method");
            let secret = take_value(&mut args, "--secret");
            let name = args.iter().skip(1).find(|a| !a.starts_with('-')).cloned();
            let (Some(name), Some(schedule)) = (name, schedule) else {
                bail!("usage: runway cron add <name> --schedule <s> [--branch B] [--env ID] [--kind deploy|http]");
            };
            let res = client
                .post(
                    &base,
                    &json!({
                        "name": name,
                        "schedule": schedule,
                        "branch": branch,
                        "environment_id": environment_id,
                        "kind": kind,
                        "http_path": http_path,
                        "http_method": http_method,
                        "secret": secret,
                    }),
                )
                .await?;
            println!("Scheduled '{name}' ({schedule})");
            if let Some(secret) = res["secret"].as_str() {
                println!("SECRET: {secret}  (shown once - store it safely)");
            }
        }
        Some("enable") | Some("disable") => {
            let want = args
                .get(1)
                .context("usage: runway cron enable|disable <id|name>")?;
            let enabled = args[0] == "enable";
            let list = cron_jobs(&client, &base).await?;
            let jid = find_job(want, &list)?;
            client
                .patch(&format!("{base}/{jid}"), &json!({ "enabled": enabled }))
                .await?;
            println!(
                "{} cron job '{want}'",
                if enabled { "Enabled" } else { "Disabled" }
            );
        }
        Some("rm") | Some("remove") | Some("delete") => {
            let yes = strip_flag(&mut args, "--yes");
            let want = args
                .get(1)
                .context("usage: runway cron rm <id|name> [--yes]")?;
            let list = cron_jobs(&client, &base).await?;
            let jid = find_job(want, &list)?;
            confirm_danger(want, "delete cron job", yes)?;
            delete_confirmed(&client, &format!("{base}/{jid}"), "delete cron job", yes).await?;
            println!("Deleted cron job '{want}'");
        }
        Some(other) => bail!("unknown cron action '{other}' — list|add|enable|disable|rm"),
    }
    Ok(())
}

async fn cron_jobs(client: &Client, base: &str) -> anyhow::Result<Vec<Value>> {
    client
        .get(base)
        .await
        .map(|r| r["cron_jobs"].as_array().cloned().unwrap_or_default())
}

/// `runway source pull <deployment-id> [--out FILE]` — download the
/// retained upload tarball for an upload deployment.
pub async fn source(mut args: Vec<String>) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    anyhow::ensure!(
        args.first().map(String::as_str) == Some("pull"),
        "usage: runway source pull <deployment-id> [--out <file>]"
    );
    args.remove(0);
    let mut id: Option<String> = None;
    let mut out: Option<String> = None;
    while let Some(arg) = args.first().cloned() {
        if arg == "--out" {
            anyhow::ensure!(args.len() >= 2, "--out requires a file path");
            out = Some(args.remove(1));
            args.remove(0);
        } else if let Some(path) = arg.strip_prefix("--out=") {
            out = Some(path.to_string());
            args.remove(0);
        } else if id.is_none() {
            id = Some(arg);
            args.remove(0);
        } else {
            bail!("unexpected argument '{arg}'");
        }
    }
    let id = id.context("usage: runway source pull <deployment-id> [--out <file>]")?;
    anyhow::ensure!(
        !id.is_empty()
            && id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'),
        "invalid deployment ID"
    );
    let out_path = std::path::PathBuf::from(out.unwrap_or_else(|| format!("{id}.tar.gz")));
    let bytes = client
        .download_to(&format!("/api/v1/deployments/{id}/source"), &out_path)
        .await?;
    println!("Downloaded {} ({bytes} bytes)", out_path.display());
    Ok(())
}

pub async fn inspect(
    deployment: Option<String>,
    usage: bool,
    json_out: bool,
) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let id = match deployment {
        Some(id) => id,
        None => latest_deployment(&client).await?,
    };
    if usage {
        anyhow::ensure!(
            !id.is_empty()
                && id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'),
            "invalid deployment ID"
        );
        let manifest = client
            .get(&format!("/api/v1/deployments/{id}/manifest"))
            .await?;
        if json_out {
            return print_json(&manifest);
        }
        println!("deployment: {id}");
        for (label, key) in [
            ("project", "project_id"),
            ("environment", "environment_id"),
            ("branch", "branch"),
            ("preset", "preset"),
            ("runtime", "runtime"),
            ("status", "status"),
            ("conclusion", "conclusion"),
        ] {
            if let Some(value) = manifest[key].as_str() {
                println!("{label}: {value}");
            }
        }
        let u = &manifest["usage"];
        println!(
            "usage: {} build / {} artifact / {} logs",
            u["build_seconds"].as_i64().unwrap_or(0),
            fmt_bytes(&u["artifact_bytes"]),
            fmt_bytes(&u["log_bytes"]),
        );
        if let Some(keys) = manifest["env_keys"].as_array() {
            if !keys.is_empty() {
                println!(
                    "env keys: {}",
                    keys.iter()
                        .filter_map(|k| k.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                );
            }
        }
        return Ok(());
    }
    let dep = inspect_deployment(&client, &id).await?;
    if json_out {
        return print_json(&dep);
    }

    println!("deployment: {id}");
    println!("dashboard:  {}/deployments/{id}", client.base_url());
    for (label, key) in [
        ("project", "project_name"),
        ("branch", "branch"),
        ("environment", "environment_id"),
        ("status", "status"),
        ("conclusion", "conclusion"),
        ("runtime", "computed_status"),
    ] {
        if let Some(value) = dep[key].as_str() {
            println!("{label}: {value}");
        }
    }
    println!(
        "preview: {}",
        deployment_preview(&dep).unwrap_or("unavailable")
    );
    if let Some(current) = dep["prod_state"]["current_deployment_id"].as_str() {
        println!("production: {current}");
    }
    if let Some(error) = dep["error"].as_str().or(dep["error"]["message"].as_str()) {
        println!("error: {error}");
    }
    Ok(())
}

/// `runway open` — print (and best-effort open) a deployment or production URL.
pub async fn open(deployment: Option<String>, print_only: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let url = if let Some(id) = deployment {
        let dep = inspect_deployment(&client, &id).await?;
        deployment_preview(&dep)
            .context("deployment has no preview URL available")?
            .to_owned()
    } else {
        let link = client::load_link()?;
        let project = client
            .get(&format!("/api/v1/projects/{}", link.project_id))
            .await?;
        if project["production_deployment_id"].is_string() {
            project["primary_url"]
                .as_str()
                .or(project["url"].as_str())
                .context("project has no production URL")?
                .to_owned()
        } else {
            let id = latest_deployment(&client).await?;
            let dep = inspect_deployment(&client, &id).await?;
            deployment_preview(&dep)
                .context("latest deployment has no preview URL available")?
                .to_owned()
        }
    };
    println!("{url}");
    if !print_only {
        open_browser(&url);
    }
    Ok(())
}

async fn inspect_deployment(client: &Client, id: &str) -> anyhow::Result<Value> {
    anyhow::ensure!(
        !id.is_empty()
            && id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'),
        "invalid deployment ID"
    );
    client.get(&format!("/api/v1/deployments/{id}")).await
}

fn deployment_preview(dep: &Value) -> Option<&str> {
    // Older instances return the deployment URL without a preview field.
    match dep.get("preview_url") {
        Some(url) => url.as_str(),
        None if dep["conclusion"].as_str() == Some("succeeded") => dep["url"].as_str(),
        None => None,
    }
}

async fn list_nodes(client: &Client) -> anyhow::Result<Vec<Value>> {
    client
        .get("/api/v1/admin/nodes")
        .await
        .map(|r| r["nodes"].as_array().cloned().unwrap_or_default())
}

async fn find_node(client: &Client, want: &str) -> anyhow::Result<Value> {
    list_nodes(client)
        .await?
        .into_iter()
        .find(|n| n["id"].as_str() == Some(want) || n["name"].as_str() == Some(want))
        .context("no node with that id or name")
}

/// `runway nodes` — admin surface for remote Docker nodes.
///   nodes [ls]                          list nodes with status + inventory
///   nodes add --command [--expires H]   print the one-line install command
///   nodes approve <id|name>             approve a waiting node
///   nodes rm <id|name>                  delete/reject a node
///   nodes token ls | token rm <id>      list or revoke enrollment tokens
pub async fn nodes(mut args: Vec<String>) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let base = "/api/v1/admin/nodes";
    let json_out = strip_json_flag(&mut args);
    let yes = strip_flag(&mut args, "--yes");

    match args.first().map(String::as_str) {
        None | Some("ls") | Some("list") => {
            if json_out {
                let res = client.get(base).await?;
                return print_json(&res);
            }
            for n in list_nodes(&client).await? {
                let meta = &n["meta"];
                let inv = [
                    meta["arch"].as_str().map(str::to_string),
                    meta["docker_version"]
                        .as_str()
                        .map(|v| format!("docker {v}")),
                    meta["cpus"].as_u64().map(|c| format!("{c} cpu")),
                    meta["mem_bytes"]
                        .as_u64()
                        .map(|m| format!("{:.1} GiB", m as f64 / 1073741824.0)),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · ");
                println!(
                    "  {:<16} {:<8} {:<32} {} · seen {}",
                    n["name"].as_str().unwrap_or(""),
                    n["status"].as_str().unwrap_or("?"),
                    n["docker_url"].as_str().unwrap_or(""),
                    inv,
                    n["updated_at"].as_str().map(ago).unwrap_or_default(),
                );
            }
        }
        Some("add") => {
            // nodes add --command [--expires <hours>]
            anyhow::ensure!(
                args.iter().any(|a| a == "--command"),
                "usage: runway nodes add --command [--expires <hours>]"
            );
            let hours: i64 = args
                .iter()
                .position(|a| a == "--expires")
                .and_then(|i| args.get(i + 1))
                .map(|v| v.parse().context("--expires must be hours"))
                .transpose()?
                .unwrap_or(24);
            let res = client
                .post(
                    &format!("{base}/tokens"),
                    &json!({ "expires_hours": hours }),
                )
                .await?;
            let token = res["token"].as_str().context("no token in response")?;
            let server = client.base_url();
            println!("Run this on the machine to enroll it as a deploy node:\n");
            println!(
                "  curl -fsSL {server}/install-node.sh | sudo RUNWAY_URL={server} RUNWAY_TOKEN={token} sh\n"
            );
            println!("Token expires in {hours}h. The node lands as 'waiting' — approve it with:");
            println!("  runway nodes approve <name>");
        }
        Some("approve") => {
            let want = args
                .get(1)
                .context("usage: runway nodes approve <id|name>")?;
            let n = find_node(&client, want).await?;
            let id = n["id"].as_str().context("node response missing id")?;
            let res = client
                .post(&format!("{base}/{id}/approve"), &json!({}))
                .await?;
            println!(
                "{} → {}",
                res["name"].as_str().unwrap_or(want),
                res["status"].as_str().unwrap_or("?")
            );
        }
        Some("rm") | Some("remove") | Some("delete") => {
            let want = args
                .get(1)
                .context("usage: runway nodes rm <id|name> [--yes]")?;
            let n = find_node(&client, want).await?;
            let id = n["id"].as_str().context("node response missing id")?;
            confirm_danger(n["name"].as_str().unwrap_or(want), "remove node", yes)?;
            client.delete(&format!("{base}/{id}")).await?;
            println!("Removed {}", n["name"].as_str().unwrap_or(want));
        }
        Some("token") => match args.get(1).map(String::as_str) {
            Some("ls") | Some("list") => {
                let res = client.get(&format!("{base}/tokens")).await?;
                if json_out {
                    return print_json(&res);
                }
                for t in res["tokens"].as_array().cloned().unwrap_or_default() {
                    let state = if t["revoked"].as_bool() == Some(true) {
                        "revoked"
                    } else if t["expired"].as_bool() == Some(true) {
                        "expired"
                    } else {
                        "active"
                    };
                    println!(
                        "  {:<34} {:<8} expires {}",
                        t["id"].as_str().unwrap_or(""),
                        state,
                        t["expires_at"].as_str().unwrap_or(""),
                    );
                }
            }
            Some("rm") | Some("revoke") => {
                let id = args
                    .get(2)
                    .context("usage: runway nodes token rm <id> [--yes]")?;
                confirm_danger(id, "revoke node token", yes)?;
                client.delete(&format!("{base}/tokens/{id}")).await?;
                println!("Revoked {id}");
            }
            _ => bail!("usage: runway nodes token ls | token rm <id> [--yes]"),
        },
        Some(other) => bail!(
            "unknown nodes action '{other}' — ls | add --command | approve | rm | token ls|rm"
        ),
    }
    Ok(())
}

// -- helpers ---------------------------------------------------------------

/// Pull a flag out of trailing-var-arg command args; returns whether
/// it was present.
pub(crate) fn strip_flag(args: &mut Vec<String>, flag: &str) -> bool {
    let had = args.iter().any(|a| a == flag);
    args.retain(|a| a != flag);
    had
}

pub(crate) fn strip_json_flag(args: &mut Vec<String>) -> bool {
    strip_flag(args, "--json")
}

/// Pull `--flag value` or `--flag=value` out of trailing-var-arg command
/// args; returns the value.
pub(crate) fn take_value(args: &mut Vec<String>, flag: &str) -> Option<String> {
    let pos = args
        .iter()
        .position(|a| a == flag || a.starts_with(&format!("{flag}=")))?;
    if let Some((_, v)) = args[pos].split_once('=') {
        let v = v.to_string();
        args.remove(pos);
        Some(v)
    } else {
        // A following flag is a missing value, not a value — leave both
        // in place so the caller reports usage instead of a bogus payload.
        let val = args.get(pos + 1)?;
        if val.starts_with('-') {
            return None;
        }
        let val = val.clone();
        args.drain(pos..=pos + 1);
        Some(val)
    }
}

/// RFC3339 → "5m ago" / "2h ago" / "3d ago"; falls back to the date prefix.
pub(crate) fn ago(iso: &str) -> String {
    let Ok(t) = chrono::DateTime::parse_from_rfc3339(iso) else {
        return iso.get(..10).unwrap_or(iso).to_string();
    };
    let s = chrono::Utc::now()
        .signed_duration_since(t)
        .num_seconds()
        .max(0);
    match s {
        0..=89 => "just now".into(),
        90..=3599 => format!("{}m ago", s / 60),
        3600..=86399 => format!("{}h ago", s / 3600),
        _ => format!("{}d ago", s / 86400),
    }
}

pub(crate) fn print_json(v: &Value) -> anyhow::Result<()> {
    println!("{}", serde_json::to_string_pretty(v)?);
    Ok(())
}

fn prompt(msg: &str) -> anyhow::Result<String> {
    print!("{msg}");
    std::io::stdout().flush()?;
    let mut s = String::new();
    std::io::stdin().read_line(&mut s)?;
    let s = s.trim().to_string();
    if s.is_empty() {
        bail!("empty input");
    }
    Ok(s)
}

/// Prompt with a default — empty input returns `default`.
fn prompt_default(msg: &str, default: &str) -> String {
    print!("{msg} ");
    let _ = std::io::stdout().flush();
    let mut s = String::new();
    if std::io::stdin().read_line(&mut s).is_err() {
        return default.to_string();
    }
    let s = s.trim().to_string();
    if s.is_empty() {
        default.to_string()
    } else {
        s
    }
}

/// Destructive-op gate: TTY requires typing the resource name; pipes
/// require an explicit --yes. Matches the Vercel/Ployz convention.
/// DELETE that handles the `409 requires_confirmation` gate: print the
/// affected dependents, prompt (or require `--yes` non-interactively), then
/// retry with `?confirm=true`.
pub(crate) async fn delete_confirmed(
    client: &Client,
    path: &str,
    action: &str,
    yes: bool,
) -> anyhow::Result<()> {
    let (status, body) = client.delete_response(path).await?;
    if status == 409 && body["code"].as_str() == Some("requires_confirmation") {
        println!(
            "{}",
            body["error"].as_str().unwrap_or("confirmation required")
        );
        if let Some(items) = body["affected"].as_array() {
            for item in items {
                println!(
                    "  - {} {} ({})",
                    item["kind"].as_str().unwrap_or("?"),
                    item["label"].as_str().unwrap_or(""),
                    item["id"].as_str().unwrap_or("")
                );
            }
        }
        if !yes {
            if !std::io::stdin().is_terminal() {
                bail!("refusing to {action} without --yes (non-interactive)");
            }
            if !confirm_yes("Continue anyway?")? {
                bail!("aborted");
            }
        }
        let sep = if path.contains('?') { '&' } else { '?' };
        let (status, body) = client
            .delete_response(&format!("{path}{sep}confirm=true"))
            .await?;
        if status >= 400 {
            bail!(
                "{status}: {}",
                body["error"].as_str().unwrap_or("delete failed")
            );
        }
        return Ok(());
    }
    if status >= 400 {
        bail!(
            "{status}: {}",
            body["error"].as_str().unwrap_or("delete failed")
        );
    }
    Ok(())
}

pub(crate) fn confirm_danger(name: &str, action: &str, yes: bool) -> anyhow::Result<()> {
    if yes {
        return Ok(());
    }
    if !std::io::stdin().is_terminal() {
        bail!("refusing to {action} {name} without --yes (non-interactive)");
    }
    print!("Type {name} to confirm {action}: ");
    std::io::stdout().flush()?;
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    if line.trim() != name {
        bail!("aborted — name did not match");
    }
    Ok(())
}

/// Yes/no prompt, defaulting to yes.
pub(crate) fn confirm_yes(msg: &str) -> anyhow::Result<bool> {
    let s = prompt_default(&format!("{msg} [Y/n]:"), "y");
    Ok(!matches!(s.to_lowercase().as_str(), "n" | "no"))
}

/// Tar+gzip a directory via the system `tar` (excludes VCS/build dirs).
/// `None` packs CWD. Returns bytes.
fn pack_dir(dir: Option<&std::path::Path>) -> anyhow::Result<Vec<u8>> {
    let mut cmd = std::process::Command::new("tar");
    cmd.args([
        "-czf",
        "-",
        "--exclude=./.git",
        "--exclude=./node_modules",
        "--exclude=*/node_modules",
        "--exclude=./.runway",
        "--exclude=*/.runway",
        "--exclude=./.vercel",
        "--exclude=*/.vercel",
        "--exclude=./.env",
        "--exclude=./.env.*",
        "--exclude=*/.env",
        "--exclude=*/.env.*",
        "--exclude=./target",
        "--exclude=*/target",
        "--exclude=./.next",
        "--exclude=*/.next",
        "--exclude=./.turbo",
        "--exclude=*/.turbo",
        ".",
    ]);
    if let Some(d) = dir {
        cmd.current_dir(d);
    }
    let out = cmd
        .output()
        .context("failed to run `tar` — required for `runway deploy`")?;
    if !out.status.success() {
        bail!("tar failed: {}", String::from_utf8_lossy(&out.stderr));
    }
    Ok(out.stdout)
}

pub(crate) async fn latest_deployment(client: &Client) -> anyhow::Result<String> {
    let link = client::load_link()?;
    let res = client
        .get(&format!(
            "/api/v1/projects/{}/deployments?limit=1",
            link.project_id
        ))
        .await?;
    res["deployments"]
        .as_array()
        .and_then(|d| d.first())
        .and_then(|d| d["id"].as_str())
        .map(String::from)
        .context("no deployments for linked project")
}

/// Print one stored log line; `step` markers render as section headers
/// instead of the raw `<ts>\tstep\t<name>` triple.
fn print_log_line(line: &str, strip_ts: bool) {
    let mut parts = line.splitn(3, '\t');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(_), Some("step"), Some(name)) => println!("--- {name} ---"),
        (Some(_), Some(_), Some(text)) if strip_ts => println!("{text}"),
        _ => println!("{line}"),
    }
}

/// Print log lines after `skip`; returns the new line count. `strip_ts`
/// drops the timestamp column — nicer while a deploy streams.
async fn print_logs(
    client: &Client,
    dep_id: &str,
    skip: usize,
    strip_ts: bool,
) -> anyhow::Result<usize> {
    let text = client
        .get_text(&format!("/api/v1/deployments/{dep_id}/logs?tail=5000"))
        .await?;
    let lines: Vec<&str> = text.lines().collect();
    for line in lines.iter().skip(skip) {
        print_log_line(line, strip_ts);
    }
    Ok(lines.len())
}

/// Poll a deployment until terminal status, optionally streaming new log
/// lines and printing status transitions. Tolerates transient edge/proxy
/// timeouts (502/503/504/524) with backoff instead of aborting mid-build.
fn scheme_of(url: &str) -> &str {
    if url.starts_with("http://") {
        "http"
    } else {
        "https"
    }
}

fn with_scheme(url_or_host: &str, scheme: &str) -> String {
    if url_or_host.starts_with("http://") || url_or_host.starts_with("https://") {
        url_or_host.to_string()
    } else {
        format!("{scheme}://{url_or_host}")
    }
}

async fn watch_deployment(
    client: &Client,
    dep_id: &str,
    stream_logs: bool,
    quiet: bool,
) -> anyhow::Result<Value> {
    let mut last = String::new();
    let mut printed = 0usize;
    let mut transient_errors = 0u32;
    loop {
        if stream_logs && !quiet {
            printed = print_logs(client, dep_id, printed, true)
                .await
                .unwrap_or(printed);
        }
        let dep = match client.get(&format!("/api/v1/deployments/{dep_id}")).await {
            Ok(dep) => {
                transient_errors = 0;
                dep
            }
            Err(e) if client::is_transient_error(&e) && transient_errors < 6 => {
                transient_errors += 1;
                if !quiet {
                    eprintln!(
                        "warn: transient edge error polling {dep_id} ({e}); retrying ({transient_errors}/6)..."
                    );
                }
                tokio::time::sleep(std::time::Duration::from_secs(
                    (2u64 << transient_errors.min(3)).min(16),
                ))
                .await;
                continue;
            }
            Err(e) => return Err(e),
        };
        let status = dep["status"].as_str().unwrap_or("?").to_string();
        let computed = dep["computed_status"].as_str().unwrap_or("");
        let label = if computed.is_empty() || computed == "unknown" || computed == status {
            status.clone()
        } else {
            format!("{status} ({computed})")
        };
        if !quiet && label != last {
            println!("status: {label}");
            last = label;
        }
        match dep["conclusion"].as_str() {
            Some("succeeded") => {
                if !quiet {
                    if stream_logs {
                        let _ = print_logs(client, dep_id, printed, true).await;
                    }
                    let scheme = dep["url"]
                        .as_str()
                        .map(scheme_of)
                        .unwrap_or_else(|| scheme_of(client.base_url()));
                    let env = dep["urls"]["environment"].as_str().unwrap_or("");
                    let imm = dep["urls"]["immutable"].as_str().unwrap_or("");
                    if !env.is_empty() && env != imm {
                        println!(
                            "Live at {} (immutable: {})",
                            with_scheme(env, scheme),
                            with_scheme(imm, scheme)
                        );
                    } else {
                        println!("Live at {}", with_scheme(imm, scheme));
                    }
                }
                return Ok(dep);
            }
            Some(other) => {
                if stream_logs && !quiet {
                    let _ = print_logs(client, dep_id, printed, true).await;
                }
                let err = dep["error"]["message"]
                    .as_str()
                    .or(dep["error"].as_str())
                    .unwrap_or("no detail");
                bail!("deployment {other}: {err}");
            }
            None => {}
        }
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    }
}

fn open_browser(url: &str) {
    // Best-effort; absence of a browser is not an error.
    for cmd in ["xdg-open", "open"] {
        if std::process::Command::new(cmd)
            .arg(url)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .is_ok()
        {
            return;
        }
    }
}

/// `runway doctor [--json] [--deps]` — preflight: API reachable, auth
/// valid, project link resolvable; `--deps` adds the live instance
/// dependency report (superadmin). Exit non-zero when a check fails.
pub async fn doctor(json_out: bool, deps: bool) -> anyhow::Result<()> {
    let mut checks = serde_json::json!({});
    let mut ok = true;
    let mut report = |name: &str, pass: bool, detail: String, checks: &mut serde_json::Value| {
        if !pass {
            ok = false;
        }
        checks[name] = serde_json::json!({ "ok": pass, "detail": detail });
        if !json_out {
            println!("{} {name} — {detail}", if pass { "ok  " } else { "FAIL" });
        }
    };

    let client = match Client::from_config() {
        Ok(c) => c,
        Err(e) => {
            report("config", false, e.to_string(), &mut checks);
            if json_out {
                println!("{checks}");
            }
            bail!("runway doctor: config unreadable");
        }
    };
    report("config", true, "credentials loaded".into(), &mut checks);

    match client.get("/health").await {
        Ok(v) => {
            let server_ok = v["status"].as_str() == Some("ok");
            report("api", server_ok, format!("{v}"), &mut checks);
            // Version skew is a warning, not a hard failure — an older
            // CLI still works, it just lacks newer commands.
            let client_v = env!("CARGO_PKG_VERSION");
            if !json_out {
                if let Some(server_v) = v["version"].as_str() {
                    if server_v != client_v {
                        println!(
                            "warn version - cli {client_v} vs server {server_v}; \
                             update the local binary for newer commands"
                        );
                    }
                }
            }
        }
        Err(e) => report("api", false, e.to_string(), &mut checks),
    }
    match client.get("/api/auth/me").await {
        Ok(v) => report(
            "auth",
            v["user"].is_object() || v["id"].is_number(),
            v["email"].as_str().unwrap_or("?").to_string(),
            &mut checks,
        ),
        Err(e) => report("auth", false, e.to_string(), &mut checks),
    }
    match client::load_link() {
        Ok(link) => match client
            .get(&format!("/api/v1/projects/{}", link.project_id))
            .await
        {
            Ok(v) => report(
                "link",
                true,
                v["name"].as_str().unwrap_or(&link.project_id).to_string(),
                &mut checks,
            ),
            Err(e) => report("link", false, e.to_string(), &mut checks),
        },
        Err(_) => report(
            "link",
            true,
            "no project linked (optional)".into(),
            &mut checks,
        ),
    }
    if deps {
        match client.get("/api/v1/admin/dependencies").await {
            Ok(v) => {
                if !json_out {
                    print_dependencies(&v);
                }
                checks["dependencies"] = json!({ "ok": true, "report": v });
            }
            Err(e) => report("dependencies", false, e.to_string(), &mut checks),
        }
    }

    if json_out {
        println!("{checks}");
    }
    if !ok {
        bail!("runway doctor: one or more checks failed");
    }
    Ok(())
}

/// `runway deps [--json]` — live dependency and self-sufficiency report.
pub async fn deps(json_out: bool) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let report = client.get("/api/v1/admin/dependencies").await?;
    if json_out {
        return print_json(&report);
    }
    print_dependencies(&report);
    Ok(())
}

fn print_dependencies(report: &Value) {
    let s = &report["summary"];
    println!(
        "self-controlled runtime: {}%",
        s["self_sufficiency_pct"].as_u64().unwrap_or(0)
    );
    println!(
        "owned: {} | self-hosted third-party: {} | external active: {} | dormant optional: {}",
        s["owned_count"].as_u64().unwrap_or(0),
        s["self_hosted_third_party_count"].as_u64().unwrap_or(0),
        s["external_active_count"].as_u64().unwrap_or(0),
        s["external_optional_off_count"].as_u64().unwrap_or(0),
    );
    println!(
        "postgres: {} ({}ms) | docker: {} | traefik: {}",
        s["postgres_version"].as_str().unwrap_or("?"),
        s["postgres_ms"].as_u64().unwrap_or(0),
        match s["docker_ms"].as_u64() {
            Some(ms) => format!("{ms}ms"),
            None => "unavailable".into(),
        },
        if s["traefik_up"].as_bool() == Some(true) {
            "up"
        } else {
            "unknown"
        },
    );
    println!(
        "runtime base images: {} remaining / {} total, {} overrides active",
        s["runner_images_remaining"].as_u64().unwrap_or(0),
        s["total_runners"].as_u64().unwrap_or(0),
        s["overrides_active"].as_u64().unwrap_or(0),
    );
    if let Some(items) = report["items"].as_array() {
        for item in items {
            println!(
                "- [{}] {} ({}) - {}",
                item["status"].as_str().unwrap_or("?"),
                item["name"].as_str().unwrap_or("?"),
                item["layer"].as_str().unwrap_or("?"),
                item["target"].as_str().unwrap_or(""),
            );
        }
    }
}

/// `runway service` — managed app primitives (blob + kv) on the linked project.
///
///   service ls | usage                    list primitives + usage (+ token kinds)
///   service enable <blob|kv>              enable a primitive (mints token pair)
///   service disable <blob|kv> [--purge]   disable; --purge deletes rows + files
///   service rotate <blob|kv>              rotate token pair (secret shown once)
///   service objects list [--prefix P]     blob object browser (moderation)
///   service objects rm <id> [--yes]       delete a blob object
///   service kv list [--prefix P]          kv entry browser
pub async fn service(mut args: Vec<String>) -> anyhow::Result<()> {
    let client = Client::from_config()?;
    let link = client::load_link()?;
    let pid = &link.project_id;
    let json_out = strip_json_flag(&mut args);
    let base = format!("/api/v1/projects/{pid}/services");

    match args.first().map(String::as_str) {
        None | Some("ls") | Some("list") | Some("usage") => {
            let res = client.get(&base).await?;
            if json_out {
                return print_json(&res);
            }
            let svcs = res["services"].as_array().cloned().unwrap_or_default();
            if svcs.is_empty() {
                println!("No managed primitives — `runway service enable <blob|kv>`.");
                return Ok(());
            }
            for s in &svcs {
                let kind = s["kind"].as_str().unwrap_or("?");
                let status = s["status"].as_str().unwrap_or("?");
                let managed = if s["managed"].as_bool() == Some(true) {
                    "managed"
                } else {
                    "unmanaged"
                };
                let tokens = s["tokens"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|v| v.as_str())
                            .collect::<Vec<_>>()
                            .join(",")
                    })
                    .unwrap_or_default();
                let usage = match s["usage"].as_object() {
                    Some(u) => {
                        if let Some(n) = u.get("keys").and_then(|v| v.as_i64()) {
                            format!(
                                "keys={} bytes={}",
                                n,
                                u.get("bytes").and_then(|v| v.as_i64()).unwrap_or(0)
                            )
                        } else if let Some(n) = u.get("objects").and_then(|v| v.as_i64()) {
                            format!(
                                "objects={} bytes={}",
                                n,
                                u.get("bytes").and_then(|v| v.as_i64()).unwrap_or(0)
                            )
                        } else {
                            String::new()
                        }
                    }
                    None => String::new(),
                };
                println!(
                    "  {:<10} {:<10} {:<10} tokens=[{}] {}",
                    kind, status, managed, tokens, usage
                );
            }
        }
        Some("enable") => {
            let kind = args
                .get(1)
                .context("usage: runway service enable <blob|kv>")?;
            if !matches!(kind.as_str(), "blob" | "kv") {
                bail!("kind must be blob or kv");
            }
            client
                .post(&format!("{base}/{kind}"), &serde_json::json!({}))
                .await?;
            println!("Enabled {kind} on project {pid}");
        }
        Some("disable") => {
            let kind: String = args
                .get(1)
                .context("usage: runway service disable <blob|kv> [--purge] [--yes]")?
                .clone();
            if !matches!(kind.as_str(), "blob" | "kv") {
                bail!("kind must be blob or kv");
            }
            let purge = strip_flag(&mut args, "--purge");
            let yes = strip_flag(&mut args, "--yes");
            if purge {
                confirm_danger(&kind, "purge service", yes)?;
            }
            let path = if purge {
                format!("{base}/{kind}?purge=true")
            } else {
                format!("{base}/{kind}")
            };
            delete_confirmed(&client, &path, "disable service", yes).await?;
            if purge {
                println!("Purged {kind} on project {pid}");
            } else {
                println!("Disabled {kind} on project {pid} (data retained)");
            }
        }
        Some("rotate") => {
            let kind = args
                .get(1)
                .context("usage: runway service rotate <blob|kv>")?;
            if !matches!(kind.as_str(), "blob" | "kv") {
                bail!("kind must be blob or kv");
            }
            let res = client
                .post(&format!("{base}/{kind}/rotate"), &serde_json::json!({}))
                .await?;
            if json_out {
                return print_json(&res);
            }
            let secret = res["secret"].as_str().unwrap_or("?");
            println!("Rotated {kind} token pair on project {pid}");
            println!("SECRET: {secret}  (shown once — store it safely)");
        }
        Some("objects") => match args.get(1).map(String::as_str) {
            None | Some("list") => {
                let prefix = take_value(&mut args, "--prefix");
                let limit = take_value(&mut args, "--limit");
                let mut path = format!("{base}/blob/objects");
                let mut params = Vec::new();
                if let Some(p) = prefix {
                    params.push(format!("prefix={}", query_escape(&p)));
                }
                if let Some(l) = limit {
                    params.push(format!("limit={l}"));
                }
                if !params.is_empty() {
                    path.push('?');
                    path.push_str(&params.join("&"));
                }
                let res = client.get(&path).await?;
                if json_out {
                    return print_json(&res);
                }
                let objs = res["objects"].as_array().cloned().unwrap_or_default();
                if objs.is_empty() {
                    println!("No blob objects yet.");
                    return Ok(());
                }
                for o in &objs {
                    println!(
                        "  {:<34} {:<60} {} {}",
                        o["id"].as_str().unwrap_or(""),
                        o["key"].as_str().unwrap_or(""),
                        fmt_bytes(&o["size"]),
                        o["content_type"].as_str().unwrap_or("")
                    );
                }
            }
            Some("rm") | Some("remove") | Some("delete") => {
                let yes = strip_flag(&mut args, "--yes");
                let object_id = args
                    .get(2)
                    .context("usage: runway service objects rm <id> [--yes]")?;
                confirm_danger(object_id, "delete blob object", yes)?;
                delete_confirmed(
                    &client,
                    &format!("{base}/blob/objects/{object_id}"),
                    "delete blob object",
                    yes,
                )
                .await?;
                println!("Deleted blob object {object_id}");
            }
            Some(other) => bail!("unknown objects action '{other}' — list|rm"),
        },
        Some("kv") => match args.get(1).map(String::as_str) {
            None | Some("list") => {
                let prefix = take_value(&mut args, "--prefix");
                let limit = take_value(&mut args, "--limit");
                let mut path = format!("{base}/kv/entries");
                let mut params = Vec::new();
                if let Some(p) = prefix {
                    params.push(format!("prefix={}", query_escape(&p)));
                }
                if let Some(l) = limit {
                    params.push(format!("limit={l}"));
                }
                if !params.is_empty() {
                    path.push('?');
                    path.push_str(&params.join("&"));
                }
                let res = client.get(&path).await?;
                if json_out {
                    return print_json(&res);
                }
                let entries = res["entries"].as_array().cloned().unwrap_or_default();
                if entries.is_empty() {
                    println!("No kv entries yet.");
                    return Ok(());
                }
                for e in &entries {
                    println!(
                        "  {:<60} {} {}",
                        e["key"].as_str().unwrap_or(""),
                        fmt_bytes(&e["size"]),
                        e["updatedAt"].as_str().unwrap_or("")
                    );
                }
            }
            Some(other) => bail!("unknown kv action '{other}' — list"),
        },
        Some(other) => {
            bail!("unknown service action '{other}' — ls|enable|disable|rotate|objects|kv")
        }
    }
    Ok(())
}
