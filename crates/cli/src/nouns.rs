//! Noun-verb CLI commands and the stdio MCP bridge.

use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::time::Duration;

use anyhow::{bail, Context};
use serde_json::{json, Value};

use crate::client::{self, Client};

fn take(args: &mut Vec<String>, flag: &str) -> Option<String> {
    let pos = args
        .iter()
        .position(|a| a == flag || a.starts_with(&format!("{flag}=")))?;
    if let Some((_, v)) = args[pos].split_once('=') {
        let v = v.to_string();
        args.remove(pos);
        Some(v)
    } else {
        let val = args.get(pos + 1)?;
        if val.starts_with('-') {
            return None;
        }
        let val = val.clone();
        args.drain(pos..=pos + 1);
        Some(val)
    }
}

fn strip(args: &mut Vec<String>, flag: &str) -> bool {
    let had = args.iter().any(|a| a == flag);
    args.retain(|a| a != flag);
    had
}

fn pos(args: &[String], idx: usize) -> Option<String> {
    args.iter()
        .filter(|a| !a.starts_with('-'))
        .nth(idx)
        .cloned()
}

fn esc(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn print(v: &Value) -> anyhow::Result<()> {
    println!("{}", serde_json::to_string_pretty(v)?);
    Ok(())
}

fn noun_help(noun: &str) -> Option<&'static str> {
    Some(match noun {
        "profile" => "Usage: runway profile <verb> [flags]\n\n  list                         List saved server profiles\n  show                         Show the active profile and config path\n  use <name>                   Select the active profile\n  delete <name>                Delete a saved profile\n\nFlags: --json\n",
        "mcp" => "Usage: runway mcp <verb> [flags]\n\n  install <client>             Configure Claude, Codex, Cursor, OpenCode or VS Code\n  serve                        Run the stdio MCP bridge to /api/mcp\n\nFlags: --dry-run --json\nClients: claude | codex | cursor | opencode | vscode\n",
        "project" => "Usage: runway project <verb> [flags]\n\n  list | ls                    List projects (default)\n  show | get <id>              Show one project\n  create <name>                Create an upload project [--preset P] [--link]\n  update <id>                  Update name/description/config\n  delete <id> --yes            Delete a project\n  bypass-secret | rotate-bypass-secret <id>\n  deploy-token create|delete <project-id> ...\n  speed|analytics <id> [--days N]\n  export|import <id> [--file|--out FILE]\n\nFlags: --json --yes --link\n",
        "deployment" => "Usage: runway deployment <verb> [flags]\n\n  list [project-id]            List deployments [--global]\n  show <id>                    Show one deployment\n  create <project-id> --yes    Queue a deployment [--branch B]\n  watch <id>                   Wait for a deployment to settle\n  logs <id> [--follow]         Stream build logs\n  redeploy|cancel|skip <id> --yes\n  rollback|promote <id> ...    Change the served environment\n  manifest|preview|stats|metrics|og|files|diff|source <id>\n  reconcile|update <id> ...\n\nFlags: --json --yes --dry-run --follow --wait\n",
        "team" => "Usage: runway team <verb> [flags]\n\n  list | ls                    List teams (default)\n  show|create|update|delete ...\n  usage <team-id> [--days N]\n  member role|remove ...\n  invite list|create|revoke|show|accept ...\n  kern get|set|delete <team-id>\n  cloudflare status|connect|disconnect|zones <team-id>\n\nFlags: --json --yes --dry-run\n",
        "key" => "Usage: runway key <verb> [flags]\n\n  list                         List API keys\n  create <name>                Mint a scoped key [--project ID] [--scopes read,deploy]\n  revoke <id> --yes            Revoke a key\n\nFlags: --json --yes\n",
        "hook" => "Usage: runway hook <verb> [flags]\n\n  list                         List deploy hooks\n  create --project ID ...      Create a deploy hook\n  delete <id> --yes            Delete a deploy hook\n\nFlags: --json --yes --dry-run\n",
        "webhook" => "Usage: runway webhook <verb> [flags]\n\n  list | ls                    List outbound webhooks\n  create --url URL ...         Create a webhook (one-time secret)\n  delete <id> --yes            Delete a webhook\n\nFlags: --team ID --json --yes\n",
        "redirect" => "Usage: runway redirect <verb> [flags]\n\n  list                         List redirect rules\n  create --source PATH --target URL ...\n  update <id> [--target URL] [--status N] [--enable|--disable]\n  delete <id> --yes            Delete a redirect rule\n\nFlags: --json --yes --dry-run\n",
        "storage" => "Usage: runway storage <verb> [flags]\n\n  list|show|create|delete|reset|link|unlink ...\n  Team-owned databases, volumes, KV and queue primitives.\n\nFlags: --team ID --json --yes\n",
        "notification" => "Usage: runway notification <verb> [flags]\n\n  list                         List notifications\n  read [id] [--all] --yes      Mark one or all notifications read\n\nFlags: --json --yes\n",
        "git" => "Usage: runway git <verb> [flags]\n\n  connections <provider>        List Git connections\n  connect|disconnect <provider> ...\n  repos|branches <connection-id> ...\n  github-app [installations]   Inspect or set up the GitHub App\n\nFlags: --json --yes --dry-run\n",
        "admin" => "Usage: runway admin <verb> [flags]\n\n  allowlist list|add|remove ...\n  jobs list|prune ...\n  system|nodes ...\n\nFlags: --json --yes --dry-run\n",
        _ => return None,
    })
}

fn print_noun_help(noun: &str, args: &[String]) -> bool {
    if !args
        .iter()
        .any(|a| a == "--help" || a == "-h" || a.eq_ignore_ascii_case("help"))
    {
        return false;
    }
    if let Some(text) = noun_help(noun) {
        print!("{text}");
    } else {
        println!("usage: runway {noun} <verb> [flags]");
    }
    true
}

pub(crate) fn confirm_or_bail(yes: bool, preview: &str, what: &str) -> anyhow::Result<()> {
    if yes {
        return Ok(());
    }
    if !preview.is_empty() {
        println!("{preview}");
    }
    if !std::io::stdin().is_terminal() {
        bail!("refusing to {what} without --yes (preview above)");
    }
    if !crate::commands::confirm_yes(&format!("{what}?"))? {
        bail!("aborted");
    }
    Ok(())
}

fn linked_project(_client: &Client, args: &mut Vec<String>) -> anyhow::Result<String> {
    if let Some(pid) = take(args, "--project") {
        return Ok(pid);
    }
    if let Some(pid) = pos(args, 0).filter(|p| p.len() >= 16) {
        // Used by commands whose first positional is the project id.
        args.retain(|a| a != &pid);
        return Ok(pid);
    }
    client::load_link().map(|l| l.project_id)
}

async fn latest_dep(client: &Client, explicit: Option<String>) -> anyhow::Result<String> {
    if let Some(id) = explicit {
        return Ok(id);
    }
    crate::commands::latest_deployment(client).await
}

/// `runway profile list|show|use <name>|delete <name>`
pub async fn profile(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("profile", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let profiles = client::profile_list();
            let active = profiles
                .iter()
                .find(|(_, _, active)| *active)
                .map(|(name, _, _)| name.clone())
                .unwrap_or_else(|| "default".into());
            if json {
                return print(&json!({
                    "active": active,
                    "profiles": profiles.iter().map(|(name, server, active)| json!({
                        "name": name, "server": server, "active": active
                    })).collect::<Vec<_>>()
                }));
            }
            for (name, server, active) in profiles {
                println!(
                    "{} {:<16} {}",
                    if active { "*" } else { " " },
                    name,
                    if server.is_empty() { "-" } else { &server }
                );
            }
            println!("config: {}", client::config_path().display());
        }
        Some("show") => {
            let cfg = client::load_config();
            let active = client::active_profile_name(&cfg);
            if json {
                return print(&json!({
                    "active": active,
                    "config": client::config_path().display().to_string(),
                    "profiles": client::profile_list().iter().map(|(name, server, active)| json!({
                        "name": name, "server": server, "active": active
                    })).collect::<Vec<_>>()
                }));
            }
            println!("active profile: {active}");
            println!("config: {}", client::config_path().display());
        }
        Some("use") => {
            let name = args.get(1).context("usage: runway profile use <name>")?;
            let (server, _) = client::use_profile(name)?;
            println!("Active profile: {name} ({server})");
        }
        Some("delete") | Some("rm") => {
            let name = args.get(1).context("usage: runway profile delete <name>")?;
            let removed = client::delete_profile(name)?;
            println!(
                "{} profile {name}",
                if removed { "Deleted" } else { "No such" }
            );
        }
        Some(other) => bail!("unknown profile action '{other}' - list|show|use|delete"),
    }
    Ok(())
}

/// `runway mcp install <claude|codex|cursor|opencode|vscode>` and
/// `runway mcp serve` (stdio bridge to the Streamable HTTP endpoint).
pub async fn mcp(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("mcp", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    match args.first().map(String::as_str) {
        Some("serve") => mcp_serve().await,
        Some("install") => {
            let dry_run = strip(&mut args, "--dry-run");
            let cl = args
                .get(1)
                .context("usage: runway mcp install <claude|codex|cursor|opencode|vscode>")?
                .to_lowercase();
            let (_server, _key, profile_name) = client::resolve_credentials()?;
            let (path, content) = install_plan(&cl, &profile_name)?;
            let before_raw = std::fs::read_to_string(&path).unwrap_or_default();
            let label = install_change_label(&cl);
            let (before_text, after_text, before_json, after_json, write_content) = match content {
                InstallContent::Json(new) => {
                    let old_value: Value = if before_raw.trim().is_empty() {
                        json!({})
                    } else {
                        serde_json::from_str(&before_raw).with_context(|| {
                            format!(
                                "{} is not valid JSON; refusing to overwrite",
                                path.display()
                            )
                        })?
                    };
                    let before_text = serde_json::to_string_pretty(&old_value)?;
                    let after_text = serde_json::to_string_pretty(&new)?;
                    let write_content = format!("{after_text}\n");
                    (
                        before_text,
                        after_text,
                        Some(old_value),
                        Some(new),
                        write_content,
                    )
                }
                InstallContent::Toml(block) => {
                    let merged = merge_codex_toml(&before_raw, &block);
                    let before_text = before_raw;
                    let after_text = merged.clone();
                    (before_text, after_text, None, None, merged)
                }
            };
            let changed = before_text != after_text;
            let diff = concise_diff(&before_text, &after_text);
            let written = !dry_run && changed;
            if json {
                let mut report = json!({
                    "client": cl,
                    "path": path.display().to_string(),
                    "dry_run": dry_run,
                    "changed": changed,
                    "written": written,
                    "diff": diff
                });
                if let Some(before) = before_json {
                    report["before"] = before;
                    report["after"] = after_json.unwrap_or(Value::Null);
                } else {
                    report["before"] = json!(before_text);
                    report["after"] = json!(after_text);
                }
                print(&report)?;
            } else {
                println!("Config: {}", path.display());
                if changed {
                    println!("Change: add/update {label} (existing keys preserved)");
                    print!("{diff}");
                } else {
                    println!("No change: {label} already up to date");
                }
                if dry_run {
                    println!("Dry run: would write {}", path.display());
                } else if changed {
                    println!(
                        "Wrote {}. Restart the client and check `runway mcp serve`.",
                        path.display()
                    );
                } else {
                    println!("Unchanged: {}", path.display());
                }
            }
            if written {
                write_atomic(&path, &write_content)?;
            }
            Ok(())
        }
        _ => bail!(
            "usage: runway mcp install <claude|codex|cursor|opencode|vscode> | runway mcp serve"
        ),
    }
}

fn install_change_label(client: &str) -> &'static str {
    match client {
        "claude" | "cursor" => "mcpServers.runway",
        "vscode" => "servers.runway",
        "opencode" => "mcp.runway",
        _ => "[mcp_servers.runway]",
    }
}

/// Show only changed lines (common prefix/suffix stripped) so text mode
/// reports a concise before/after instead of dumping the whole config.
fn concise_diff(before: &str, after: &str) -> String {
    if before == after {
        return String::new();
    }
    let old: Vec<&str> = before.lines().collect();
    let new: Vec<&str> = after.lines().collect();
    let mut prefix = 0;
    while prefix < old.len() && prefix < new.len() && old[prefix] == new[prefix] {
        prefix += 1;
    }
    let mut suffix = 0;
    while suffix + prefix < old.len()
        && suffix + prefix < new.len()
        && old[old.len() - 1 - suffix] == new[new.len() - 1 - suffix]
    {
        suffix += 1;
    }
    let mut out = String::new();
    for line in &old[prefix..old.len() - suffix] {
        out.push_str("- ");
        out.push_str(line);
        out.push('\n');
    }
    for line in &new[prefix..new.len() - suffix] {
        out.push_str("+ ");
        out.push_str(line);
        out.push('\n');
    }
    if out.is_empty() {
        out.push_str("+ ");
        out.push_str(after);
        out.push('\n');
    }
    out
}

enum InstallContent {
    Json(Value),
    Toml(String),
}

fn install_plan(client: &str, profile: &str) -> anyhow::Result<(PathBuf, InstallContent)> {
    let cwd = std::env::current_dir()?;
    let home = std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| cwd.clone());
    let profile_env = json!({ "RUNWAY_PROFILE": profile });
    match client {
        "claude" => {
            let path = cwd.join(".mcp.json");
            let old = read_json_or_empty(&path)?;
            let mut next = old;
            let obj = next
                .as_object_mut()
                .context(".mcp.json must be an object")?;
            let servers = obj
                .entry("mcpServers".to_string())
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .context("mcpServers must be an object")?;
            servers.insert(
                "runway".into(),
                json!({ "command": "runway", "args": ["mcp", "serve"], "env": profile_env }),
            );
            Ok((path, InstallContent::Json(next)))
        }
        "cursor" => {
            let path = cwd.join(".cursor").join("mcp.json");
            let mut next = read_json_or_empty(&path)?;
            let obj = next
                .as_object_mut()
                .context("cursor mcp.json must be an object")?;
            let servers = obj
                .entry("mcpServers".to_string())
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .context("mcpServers must be an object")?;
            servers.insert(
                "runway".into(),
                json!({ "command": "runway", "args": ["mcp", "serve"], "env": profile_env }),
            );
            Ok((path, InstallContent::Json(next)))
        }
        "vscode" => {
            let path = cwd.join(".vscode").join("mcp.json");
            let mut next = read_json_or_empty(&path)?;
            let obj = next
                .as_object_mut()
                .context("vscode mcp.json must be an object")?;
            let servers = obj
                .entry("servers".to_string())
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .context("servers must be an object")?;
            servers.insert(
                "runway".into(),
                json!({
                    "type": "stdio",
                    "command": "runway",
                    "args": ["mcp", "serve"],
                    "env": profile_env
                }),
            );
            Ok((path, InstallContent::Json(next)))
        }
        "opencode" => {
            let path = if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
                PathBuf::from(xdg).join("opencode").join("opencode.json")
            } else {
                cwd.join("opencode.json")
            };
            let mut next = read_json_or_empty(&path)?;
            let obj = next
                .as_object_mut()
                .context("opencode.json must be an object")?;
            let map = obj
                .entry("mcp".to_string())
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .context("mcp must be an object")?;
            map.insert(
                "runway".into(),
                json!({
                    "type": "local",
                    "command": ["runway", "mcp", "serve"],
                    "enabled": true,
                    "environment": profile_env
                }),
            );
            Ok((path, InstallContent::Json(next)))
        }
        "codex" => {
            let base = std::env::var("CODEX_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|_| home.join(".codex"));
            let path = base.join("config.toml");
            let block = format!(
                "command = \"runway\"\nargs = [\"mcp\", \"serve\"]\nenv = {{ RUNWAY_PROFILE = \"{}\" }}\n",
                profile.replace('"', "")
            );
            Ok((path, InstallContent::Toml(block)))
        }
        other => {
            bail!("unknown MCP client '{other}' - use claude, codex, cursor, opencode or vscode")
        }
    }
}

fn read_json_or_empty(path: &std::path::Path) -> anyhow::Result<Value> {
    let raw = match std::fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!({})),
        Err(e) => return Err(e).with_context(|| format!("cannot read {}", path.display())),
    };
    if raw.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str(&raw).with_context(|| {
        format!(
            "{} is not valid JSON; refusing to overwrite",
            path.display()
        )
    })
}

fn merge_codex_toml(old: &str, body: &str) -> String {
    // Replace an existing [mcp_servers.runway] table in place, else append.
    let header = "[mcp_servers.runway]";
    let mut out = String::new();
    let mut skipping = false;
    let mut inserted = false;
    for line in old.lines() {
        let trimmed = line.trim();
        if trimmed == header {
            skipping = true;
            if !inserted {
                out.push_str(header);
                out.push('\n');
                out.push_str(body);
                inserted = true;
            }
            continue;
        }
        if skipping && trimmed.starts_with('[') {
            skipping = false;
        }
        if !skipping {
            out.push_str(line);
            out.push('\n');
        }
    }
    if !inserted {
        if !out.is_empty() && !out.ends_with("\n\n") {
            if !out.ends_with('\n') {
                out.push('\n');
            }
            out.push('\n');
        }
        out.push_str(header);
        out.push('\n');
        out.push_str(body);
    }
    if !out.ends_with('\n') {
        out.push('\n');
    }
    out
}

fn write_atomic(path: &std::path::Path, content: &str) -> anyhow::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_file_name(format!(
        ".{}.tmp-{}",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("config"),
        std::process::id()
    ));
    let existed = path.exists();
    std::fs::write(&tmp, content)?;
    if existed {
        if let Ok(meta) = std::fs::metadata(path) {
            let _ = std::fs::set_permissions(&tmp, meta.permissions());
        }
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
}

async fn mcp_serve() -> anyhow::Result<()> {
    let (server, token, _profile) = client::resolve_credentials()?;
    let endpoint = format!("{}/api/mcp", server.trim_end_matches('/'));
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .context("building HTTP client")?;
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    let mut session: Option<String> = None;
    let mut protocol: Option<String> = None;
    for line in stdin.lock().lines() {
        let line = line.context("reading stdin")?;
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let msg: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(e) => {
                let err = json!({
                    "jsonrpc": "2.0", "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                });
                writeln!(stdout, "{}", err)?;
                stdout.flush()?;
                continue;
            }
        };
        let method = msg["method"].as_str().unwrap_or("");
        let has_id = !msg["id"].is_null();
        let mut req = http
            .post(&endpoint)
            .bearer_auth(&token)
            .header("accept", "application/json, text/event-stream")
            .json(&msg);
        if let Some(sid) = &session {
            req = req.header("mcp-session-id", sid);
        }
        if let Some(ver) = &protocol {
            req = req.header("mcp-protocol-version", ver);
        }
        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                if has_id {
                    let err = json!({
                        "jsonrpc": "2.0", "id": msg["id"],
                        "error": { "code": -32000, "message": format!("Runway unreachable at {endpoint}: {e}") }
                    });
                    writeln!(stdout, "{}", err)?;
                    stdout.flush()?;
                }
                continue;
            }
        };
        let status = resp.status();
        let sid_header = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let text = resp.text().await.unwrap_or_default();
        if method == "initialize" {
            if !status.is_success() {
                if has_id {
                    let detail: String = text.chars().take(400).collect();
                    let message = if detail.trim().is_empty() {
                        format!("Runway returned HTTP {status} with no JSON-RPC body")
                    } else {
                        format!("Runway returned HTTP {status}: {detail}")
                    };
                    let err = json!({
                        "jsonrpc": "2.0", "id": msg["id"],
                        "error": { "code": -32000, "message": message }
                    });
                    writeln!(stdout, "{}", err)?;
                    stdout.flush()?;
                }
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(&text) {
                if v.get("error").is_none() && v["result"].is_object() {
                    if let Some(ver) = v["result"]["protocolVersion"].as_str() {
                        protocol = Some(ver.to_string());
                    }
                    if let Some(sid) = sid_header {
                        session = Some(sid);
                    }
                }
            }
            if has_id && !text.trim().is_empty() {
                writeln!(stdout, "{}", compact_line(&text))?;
                stdout.flush()?;
            }
            continue;
        }
        if status.is_success() {
            if let Some(sid) = sid_header {
                session = Some(sid);
            }
        }
        if method.starts_with("notifications/") {
            continue;
        }
        if !has_id {
            continue;
        }
        if text.trim().is_empty() {
            let err = json!({
                "jsonrpc": "2.0", "id": msg["id"],
                "error": { "code": -32000, "message": format!("Runway returned HTTP {status} with no JSON-RPC body") }
            });
            writeln!(stdout, "{}", err)?;
        } else if status.is_success() {
            writeln!(stdout, "{}", compact_line(&text))?;
        } else {
            let err = json!({
                "jsonrpc": "2.0", "id": msg["id"],
                "error": { "code": -32000, "message": format!("Runway returned HTTP {status}: {}", text.chars().take(400).collect::<String>()) }
            });
            writeln!(stdout, "{}", err)?;
        }
        stdout.flush()?;
    }
    Ok(())
}

fn compact_line(text: &str) -> String {
    // Streamable HTTP answers a single JSON object; make it one stdio line.
    serde_json::from_str::<Value>(text)
        .ok()
        .and_then(|v| serde_json::to_string(&v).ok())
        .unwrap_or_else(|| text.lines().collect::<Vec<_>>().join(" "))
}

/// `runway project <verb>` - project operations.
pub async fn project(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("project", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let client = Client::from_config()?;
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = client.get("/api/v1/projects").await?;
            if json {
                return print(&res);
            }
            for p in res["projects"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {}  {}",
                    p["id"].as_str().unwrap_or("?"),
                    p["name"].as_str().unwrap_or("?"),
                    p["url"].as_str().unwrap_or("")
                );
            }
        }
        Some("show") | Some("get") => {
            let pid = args.get(1).context("usage: runway project show <id>")?;
            let res = client.get(&format!("/api/v1/projects/{pid}")).await?;
            if json {
                return print(&res);
            }
            println!("{} ({})", res["name"].as_str().unwrap_or("?"), pid);
            println!("url: {}", res["primary_url"].as_str().unwrap_or("-"));
            println!("repo: {} [{}]", res["repo_full_name"].as_str().unwrap_or("-"), res["repo_branch"].as_str().unwrap_or("-"));
            println!("production: {}", res["production_deployment_id"].as_str().unwrap_or("-"));
        }
        Some("create") => {
            let name = args.get(1).cloned().context("usage: runway project create <name> [--provider upload] [--preset P] [--repo owner/repo] [--branch B] [--link]")?;
            let provider = take(&mut args, "--provider").unwrap_or_else(|| "upload".into());
            let preset = take(&mut args, "--preset");
            let repo = take(&mut args, "--repo").or_else(|| take(&mut args, "--repo-full-name"));
            let branch = take(&mut args, "--branch");
            let installation = take(&mut args, "--installation-id");
            let connection = take(&mut args, "--connection-id");
            let link = strip(&mut args, "--link");
            let mut body = json!({
                "name": name,
                "provider": provider,
                "repo_full_name": repo.unwrap_or_else(|| name.clone()),
                "branch": branch,
                "preset": preset,
            });
            if let Some(v) = installation {
                body["installation_id"] = json!(v.parse::<i64>().context("--installation-id must be an integer")?);
            }
            if let Some(v) = connection {
                body["connection_id"] = json!(v.parse::<i64>().context("--connection-id must be an integer")?);
            }
            let res = client.post("/api/v1/projects", &body).await?;
            if json {
                print(&res)?;
            } else {
                println!(
                    "Created project {} ({})",
                    res["name"].as_str().unwrap_or(&name),
                    res["id"].as_str().unwrap_or("?")
                );
            }
            if link {
                if let Some(id) = res["id"].as_str() {
                    crate::commands::link(Some(id.to_string()), true).await?;
                }
            }
        }
        Some("update") => {
            let pid = args.get(1).context("usage: runway project update <id> [--name N] [--description D] [--config JSON]")?.clone();
            let mut body = serde_json::Map::new();
            if let Some(name) = take(&mut args, "--name") {
                body.insert("name".into(), json!(name));
            }
            if let Some(desc) = take(&mut args, "--description") {
                body.insert("description".into(), json!(desc));
            }
            if let Some(raw) = take(&mut args, "--config") {
                let config: Value = serde_json::from_str(&raw).context("--config must be valid JSON")?;
                body.insert("config".into(), config);
            }
            if body.is_empty() {
                bail!("provide --name, --description or --config");
            }
            let res = client
                .patch(&format!("/api/v1/projects/{pid}"), &Value::Object(body))
                .await?;
            if json {
                return print(&res);
            }
            println!("Updated project {pid}");
        }
        Some("delete") | Some("rm") => {
            let yes = strip(&mut args, "--yes");
            let pid = args.get(1).context("usage: runway project delete <id> --yes")?.clone();
            let project = client.get(&format!("/api/v1/projects/{pid}")).await?;
            let name = project["name"].as_str().unwrap_or(&pid).to_string();
            crate::commands::confirm_danger(&name, "delete project", yes)?;
            crate::commands::delete_confirmed(
                &client,
                &format!("/api/v1/projects/{pid}?confirm=true"),
                "delete project",
                yes,
            )
            .await?;
            println!("Deleted project {pid}");
        }
        Some("bypass-secret") => {
            let pid = args.get(1).context("usage: runway project bypass-secret <id>")?;
            let res = client
                .get(&format!("/api/v1/projects/{pid}/protection/bypass-secret"))
                .await?;
            if json {
                return print(&res);
            }
            println!("{}", res["secret"].as_str().unwrap_or("-"));
        }
        Some("rotate-bypass-secret") => {
            let yes = strip(&mut args, "--yes");
            let pid = args
                .get(1)
                .context("usage: runway project rotate-bypass-secret <id> --yes")?
                .clone();
            crate::commands::confirm_danger(&pid, "rotate bypass secret", yes)?;
            let res = client
                .post(
                    &format!("/api/v1/projects/{pid}/protection/bypass-secret/rotate"),
                    &json!({}),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("SECRET: {}", res["secret"].as_str().unwrap_or("?"));
        }
        Some("deploy-token") => match args.get(1).map(String::as_str) {
            Some("create") => {
                let pid = args.get(2).context("usage: runway project deploy-token create <project-id> --name N [--environment E]")?.clone();
                let name = take(&mut args, "--name").unwrap_or_else(|| "cli".into());
                let environment_id = take(&mut args, "--environment").or_else(|| take(&mut args, "--env"));
                let res = client
                    .post(
                        &format!("/api/v1/projects/{pid}/deploy-tokens"),
                        &json!({ "name": name, "environment_id": environment_id }),
                    )
                    .await?;
                if json {
                    return print(&res);
                }
                println!("id: {}", res["id"].as_str().unwrap_or("?"));
                println!("TOKEN: {} (shown once)", res["token"].as_str().unwrap_or("?"));
            }
            Some("delete") | Some("rm") => {
                let yes = strip(&mut args, "--yes");
                let pid = args.get(2).context("usage: runway project deploy-token delete <project-id> <token-id> --yes")?.clone();
                let token_id = args.get(3).context("usage: runway project deploy-token delete <project-id> <token-id> --yes")?.clone();
                crate::commands::confirm_danger(&token_id, "revoke deploy token", yes)?;
                crate::commands::delete_confirmed(
                    &client,
                    &format!("/api/v1/projects/{pid}/deploy-tokens/{token_id}"),
                    "revoke deploy token",
                    yes,
                )
                .await?;
                println!("Revoked deploy token {token_id}");
            }
            _ => bail!("usage: runway project deploy-token create|delete ..."),
        },
        Some("speed") | Some("analytics") => {
            let verb = args[0].clone();
            let pid = args.get(1).context("usage: runway project speed|analytics <project-id> [--days N]")?.clone();
            let days: i64 = take(&mut args, "--days").unwrap_or_else(|| "7".into()).parse().context("--days must be an integer")?;
            let res = client
                .get(&format!("/api/v1/projects/{pid}/{verb}?days={days}"))
                .await?;
            if json {
                return print(&res);
            }
            println!("{verb} ({days}d): {}", serde_json::to_string_pretty(&res)?);
        }
        Some("import") => {
            let pid = args.get(1).context("usage: runway project import <id> --file export.json")?.clone();
            let path = take(&mut args, "--file").context("--file <path> required")?;
            let raw = std::fs::read_to_string(&path).with_context(|| format!("reading {path}"))?;
            let body: Value = serde_json::from_str(&raw).context("import file is not valid JSON")?;
            let res = client.post(&format!("/api/v1/projects/{pid}/import"), &body).await?;
            if json {
                return print(&res);
            }
            println!("Imported into {pid}");
        }
        Some("export") => {
            let pid = args.get(1).context("usage: runway project export <id> [--out file]")?.clone();
            let res = client.get(&format!("/api/v1/projects/{pid}/export")).await?;
            if let Some(out) = take(&mut args, "--out") {
                std::fs::write(&out, serde_json::to_string_pretty(&res)?)?;
                println!("Wrote {out} (contains decrypted env values - handle as a secret)");
            } else if json {
                return print(&res);
            } else {
                println!("{}", serde_json::to_string_pretty(&res)?);
            }
        }
        Some(other) => bail!("unknown project action '{other}' - list|show|create|update|delete|bypass-secret|rotate-bypass-secret|deploy-token|speed|analytics|export|import"),
    }
    Ok(())
}

/// `runway deployment <verb>`.
pub async fn deployment(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("deployment", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let client = Client::from_config()?;
    let verb = args.first().cloned().unwrap_or_else(|| "list".into());
    let rest: Vec<String> = args.iter().skip(1).cloned().collect();
    match verb.as_str() {
        "list" | "ls" => {
            let mut rest = rest;
            let global = strip(&mut rest, "--global");
            let limit = take(&mut rest, "--limit").unwrap_or_else(|| "20".into());
            let pid = if global {
                None
            } else {
                take(&mut rest, "--project").or_else(|| rest.first().cloned())
            };
            let path = match pid {
                Some(pid) => format!("/api/v1/projects/{pid}/deployments?limit={limit}"),
                None => format!("/api/v1/deployments?limit={limit}"),
            };
            let res = client.get(&path).await?;
            if json {
                return print(&res);
            }
            for d in res["deployments"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {:<10}  {}  {}",
                    short_id(d["id"].as_str()),
                    d["conclusion"].as_str().or_else(|| d["status"].as_str()).unwrap_or("-"),
                    d["project_name"].as_str().or_else(|| d["project_id"].as_str()).unwrap_or(""),
                    d["branch"].as_str().unwrap_or("")
                );
            }
        }
        "show" | "get" | "inspect" => {
            let id = latest_dep(&client, rest.into_iter().find(|a| !a.starts_with('-'))).await?;
            let res = client.get(&format!("/api/v1/deployments/{id}")).await?;
            if json {
                return print(&res);
            }
            println!("deployment: {id}");
            println!("status: {} {}", res["status"].as_str().unwrap_or("?"), res["conclusion"].as_str().unwrap_or(""));
            println!("url: {}", res["url"].as_str().unwrap_or("-"));
            println!("branch: {}", res["branch"].as_str().unwrap_or("-"));
        }
        "create" => {
            let mut rest = rest;
            let yes = strip(&mut rest, "--yes");
            let pid = take(&mut rest, "--project")
                .or_else(|| rest.first().cloned())
                .context("usage: runway deployment create <project-id> [--branch B] [--yes]")?;
            let branch = take(&mut rest, "--branch");
            if !yes {
                let project = client.get(&format!("/api/v1/projects/{pid}")).await?;
                confirm_or_bail(
                    false,
                    &format!(
                        "would deploy {} ({}) on branch {}",
                        project["name"].as_str().unwrap_or(&pid),
                        pid,
                        branch.as_deref().unwrap_or_else(|| project["repo_branch"].as_str().unwrap_or("main"))
                    ),
                    "deploy",
                )?;
            }
            let res = client
                .post(
                    &format!("/api/v1/projects/{pid}/deployments"),
                    &json!({ "branch": branch }),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("Deployment {} queued", res["id"].as_str().unwrap_or("?"));
        }
        "trigger" => {
            let mut rest = rest;
            let pid = take(&mut rest, "--project").context("usage: runway deployment trigger --project <id> [--branch B] --token-stdin")?;
            let branch = take(&mut rest, "--branch");
            let token_stdin = strip(&mut rest, "--token-stdin");
            let token = if token_stdin {
                use std::io::Read;
                let mut raw = String::new();
                std::io::stdin().read_to_string(&mut raw)?;
                raw.trim().to_string()
            } else {
                std::env::var("RUNWAY_DEPLOY_TOKEN").context("pass --token-stdin or set RUNWAY_DEPLOY_TOKEN (never pass tokens as arguments)")?
            };
            anyhow::ensure!(!token.is_empty(), "deploy token is empty");
            let server = take(&mut rest, "--server")
                .or_else(|| std::env::var("RUNWAY_SERVER").ok())
                .or_else(|| client::load_config().server)
                .context("set --server or RUNWAY_SERVER")?;
            let resp = reqwest::Client::new()
                .post(format!("{}/api/deploy", server.trim_end_matches('/')))
                .header("X-Deploy-Token", &token)
                .json(&json!({ "project_id": pid, "branch": branch }))
                .send()
                .await?;
            let status = resp.status();
            let body: Value = resp.json().await.unwrap_or_default();
            if !status.is_success() {
                bail!("{}: {}", status, body["error"].as_str().unwrap_or("deploy trigger failed"));
            }
            if json {
                return print(&body);
            }
            println!("Deployment {} {} ({})", body["id"].as_str().unwrap_or("?"), body["status"].as_str().unwrap_or(""), body["url"].as_str().unwrap_or(""));
        }
        "manifest" | "preview" | "stats" | "metrics" | "og" | "files" | "source" | "diff" => {
            let mut rest = rest;
            let id = latest_dep(&client, rest.iter().find(|a| !a.starts_with('-')).cloned()).await?;
            let env = take(&mut rest, "--environment").unwrap_or_else(|| "prod".into());
            let path = match verb.as_str() {
                "diff" => format!("/api/v1/deployments/{id}/diff?environment_id={}", esc(&env)),
                "manifest" | "preview" | "stats" | "metrics" | "og" | "files" | "source" => {
                    format!("/api/v1/deployments/{id}/{verb}")
                }
                _ => unreachable!(),
            };
            if verb == "source" {
                let out = take(&mut rest, "--out").unwrap_or_else(|| format!("{id}.tar.gz"));
                let bytes = client
                    .download_to(&format!("/api/v1/deployments/{id}/source"), std::path::Path::new(&out))
                    .await?;
                println!("Downloaded {out} ({bytes} bytes)");
                return Ok(());
            }
            let res = client.get(&path).await?;
            return print(&res);
        }
        "logs" => {
            let mut rest = rest;
            let follow = strip(&mut rest, "--follow");
            let id = latest_dep(&client, rest.iter().find(|a| !a.starts_with('-')).cloned()).await?;
            crate::commands::logs(Some(id), follow, false).await?;
        }
        "watch" => {
            let mut rest = rest;
            let id = latest_dep(&client, rest.iter().find(|a| !a.starts_with('-')).cloned()).await?;
            let max: u64 = take(&mut rest, "--wait-seconds")
                .or_else(|| take(&mut rest, "--wait"))
                .unwrap_or_else(|| "60".into())
                .parse()
                .context("--wait must be seconds")?;
            let started = std::time::Instant::now();
            let mut last = String::new();
            loop {
                let dep = client.get(&format!("/api/v1/deployments/{id}")).await?;
                let label = format!(
                    "{} {}",
                    dep["status"].as_str().unwrap_or("?"),
                    dep["conclusion"].as_str().unwrap_or("")
                )
                .trim()
                .to_string();
                if label != last {
                    if !json {
                        println!("status: {label}");
                    }
                    last = label;
                }
                if dep["conclusion"].as_str().is_some() {
                    if json {
                        print(&dep)?;
                    }
                    return Ok(());
                }
                if started.elapsed() >= Duration::from_secs(max) {
                    if json {
                        print(&dep)?;
                    } else {
                        println!("still running after {max}s");
                    }
                    return Ok(());
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }
        "redeploy" => {
            let mut rest = rest;
            let yes = strip(&mut rest, "--yes");
            let wait = strip(&mut rest, "--wait");
            let follow = strip(&mut rest, "--follow");
            let id = latest_dep(&client, rest.iter().find(|a| !a.starts_with('-')).cloned()).await?;
            confirm_or_bail(
                yes,
                &format!("would redeploy deployment {id}"),
                "redeploy deployment",
            )?;
            let res = client.post(&format!("/api/v1/deployments/{id}/redeploy"), &json!({})).await?;
            let new_id = res["id"].as_str().unwrap_or("?").to_string();
            if json {
                return print(&res);
            }
            println!("Redeployed as {new_id}");
            if wait || follow {
                crate::commands::deploy(true, false, follow, Some(new_id), false, None, false, true).await?;
            }
        }
        "cancel" | "skip" => {
            let mut rest = rest;
            let yes = strip(&mut rest, "--yes");
            let id = latest_dep(&client, rest.iter().find(|a| !a.starts_with('-')).cloned()).await?;
            confirm_or_bail(yes, &format!("would {verb} deployment {id}"), &format!("{verb} deployment"))?;
            let res = client.post(&format!("/api/v1/deployments/{id}/{verb}"), &json!({})).await?;
            if json {
                return print(&res);
            }
            println!("Deployment {id} {verb}ped");
        }
        "promote" => {
            let mut rest = rest;
            let yes = strip(&mut rest, "--yes");
            let dry_run = strip(&mut rest, "--dry-run");
            let id = latest_dep(&client, rest.iter().find(|a| !a.starts_with('-')).cloned()).await?;
            let env = take(&mut rest, "--environment").unwrap_or_else(|| "prod".into());
            let diff = client
                .get(&format!("/api/v1/deployments/{id}/diff?environment_id={}", esc(&env)))
                .await?;
            if dry_run || !yes {
                if json {
                    print(&diff)?;
                } else {
                    crate::commands::print_promotion_diff(&diff);
                }
                if dry_run {
                    return Ok(());
                }
                confirm_or_bail(false, "", "promote")?;
            }
            let res = client
                .post(&format!("/api/v1/deployments/{id}/promote"), &json!({ "environment_id": env }))
                .await?;
            if json {
                return print(&res);
            }
            println!("{env} now serves deployment {}", res["deployment_id"].as_str().unwrap_or(&id));
        }
        "rollback" => {
            let mut rest = rest;
            let yes = strip(&mut rest, "--yes");
            let env = take(&mut rest, "--environment")
                .or_else(|| rest.first().cloned())
                .unwrap_or_else(|| "prod".into());
            let pid = match take(&mut rest, "--project") {
                Some(pid) => pid,
                None => linked_project(&client, &mut Vec::new())?,
            };
            confirm_or_bail(yes, &format!("would roll back environment {env} of project {pid}"), "roll back")?;
            let res = client
                .post(
                    &format!("/api/v1/projects/{pid}/environments/{}/rollback", esc(&env)),
                    &json!({}),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("{env} rolled back to {}", res["deployment_id"].as_str().unwrap_or("?"));
        }
        "reconcile" => {
            let mut rest = rest;
            let yes = strip(&mut rest, "--yes");
            let id = latest_dep(&client, rest.iter().find(|a| !a.starts_with('-')).cloned()).await?;
            confirm_or_bail(yes, &format!("would reconcile edge state for deployment {id}"), "reconcile")?;
            let res = client.post(&format!("/api/v1/deployments/{id}/reconcile"), &json!({})).await?;
            if json {
                return print(&res);
            }
            println!("Reconciled deployment {id}");
        }
        "update" => {
            let mut rest = rest;
            let id = rest.first().context("usage: runway deployment update <id> --public-inspect true|false")?.clone();
            let public = take(&mut rest, "--public-inspect").unwrap_or_else(|| "false".into());
            let flag = matches!(public.as_str(), "1" | "true" | "yes" | "on");
            let res = client
                .patch(&format!("/api/v1/deployments/{id}"), &json!({ "public_inspect": flag }))
                .await?;
            if json {
                return print(&res);
            }
            println!("public_inspect={flag}");
        }
        other => bail!("unknown deployment action '{other}' - list|show|create|trigger|watch|rollback|promote|diff|redeploy|cancel|skip|logs|manifest|preview|stats|metrics|og|files|source|reconcile|update"),
    }
    Ok(())
}

fn short_id(value: Option<&str>) -> String {
    value
        .map(|s| s.chars().take(7).collect())
        .unwrap_or_else(|| "?".into())
}

/// `runway team <verb>` - teams, members, invites, KERN and Cloudflare.
pub async fn team(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("team", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let client = Client::from_config()?;
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = client.get("/api/v1/teams").await?;
            if json {
                return print(&res);
            }
            for t in res["teams"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {} ({})",
                    t["id"].as_str().unwrap_or("?"),
                    t["name"].as_str().unwrap_or("?"),
                    t["role"].as_str().unwrap_or("member")
                );
            }
        }
        Some("show") | Some("get") => {
            let tid = args.get(1).context("usage: runway team show <team-id>")?;
            let res = client.get(&format!("/api/v1/teams/{tid}")).await?;
            if json {
                return print(&res);
            }
            let team = &res["team"];
            println!("{} ({})", team["name"].as_str().unwrap_or("?"), tid);
            for m in team["members"].as_array().cloned().unwrap_or_default() {
                println!("  {}  {} (user {})", m["role"].as_str().unwrap_or("?"), m["username"].as_str().unwrap_or("?"), m["user_id"]);
            }
        }
        Some("create") => {
            let name = args.get(1).context("usage: runway team create <name>")?;
            let res = client.post("/api/v1/teams", &json!({ "name": name })).await?;
            if json {
                return print(&res);
            }
            println!("Created team {} ({})", res["team"]["name"].as_str().unwrap_or(name), res["team"]["id"].as_str().unwrap_or("?"));
        }
        Some("update") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let tid = rest.first().context("usage: runway team update <team-id> --name N")?.clone();
            let name = take(&mut rest, "--name").context("--name required")?;
            let res = client.patch(&format!("/api/v1/teams/{tid}"), &json!({ "name": name })).await?;
            if json { return print(&res); }
            println!("Updated team {tid}");
        }
        Some("delete") | Some("rm") => {
            let yes = strip(&mut args, "--yes");
            let tid = args.get(1).context("usage: runway team delete <team-id> --yes")?.clone();
            crate::commands::confirm_danger(&tid, "delete team", yes)?;
            crate::commands::delete_confirmed(&client, &format!("/api/v1/teams/{tid}"), "delete team", yes).await?;
            println!("Deleted team {tid}");
        }
        Some("usage") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let tid = rest.first().context("usage: runway team usage <team-id> [--days N]")?.clone();
            let days: i64 = take(&mut rest, "--days").unwrap_or_else(|| "30".into()).parse().context("--days must be an integer")?;
            let res = client.get(&format!("/api/v1/teams/{tid}/usage?days={days}")).await?;
            if json { return print(&res); }
            println!("{}", serde_json::to_string_pretty(&res)?);
        }
        Some("kern") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let action = rest.first().cloned().unwrap_or_else(|| "get".into());
            let tid = rest.get(1).context("usage: runway team kern get|set|delete <team-id>")?.clone();
            let path = format!("/api/v1/teams/{tid}/kern");
            match action.as_str() {
                "get" => {
                    let res = client.get(&path).await?;
                    if json { return print(&res); }
                    println!("configured: {}", res["configured"].as_bool().unwrap_or(false));
                        if res["configured"].as_bool() == Some(true) {
                            println!("url: {}\nproject: {}", res["url"].as_str().unwrap_or("-"), res["project"].as_str().unwrap_or("-"));
                        }
                }
                "set" => {
                    let url = take(&mut rest, "--url").context("--url required")?;
                    let token = if strip(&mut rest, "--token-stdin") {
                        use std::io::Read;
                        let mut raw = String::new();
                        std::io::stdin().read_to_string(&mut raw)?;
                        raw.trim().to_string()
                    } else {
                        std::env::var("RUNWAY_KERN_TOKEN").context("pass --token-stdin or set RUNWAY_KERN_TOKEN (never pass tokens as arguments)")?
                    };
                    let project = take(&mut rest, "--project").context("--project required")?;
                    let res = client.put(&path, &json!({ "url": url, "token": token, "project": project })).await?;
                    if json { return print(&res); }
                    println!("Saved KERN credentials for team {tid}");
                }
                "delete" | "rm" => {
                    let yes = strip(&mut rest, "--yes");
                    crate::commands::confirm_danger(&tid, "delete KERN credentials", yes)?;
                    crate::commands::delete_confirmed(&client, &path, "delete KERN credentials", yes).await?;
                    println!("Removed KERN credentials for team {tid}");
                }
                other => bail!("unknown team kern action '{other}' - get|set|delete"),
            }
        }
        Some("member") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let action = rest.first().context("usage: runway team member role|remove <team-id> <user-id>")?.clone();
            let tid = rest.get(1).context("usage: runway team member role <team-id> <user-id> --role R")?.clone();
            let uid: i64 = rest.get(2).context("usage: runway team member role <team-id> <user-id>")?.parse().context("user id must be an integer")?;
            match action.as_str() {
                "role" => {
                    let role = take(&mut rest, "--role").context("--role required")?;
                    let res = client.patch(&format!("/api/v1/teams/{tid}/members/{uid}"), &json!({ "role": role })).await?;
                    if json { return print(&res); }
                    println!("Updated member {uid} to {role}");
                }
                "remove" | "rm" => {
                    let yes = strip(&mut rest, "--yes");
                    crate::commands::confirm_danger(&format!("{uid}"), "remove team member", yes)?;
                    crate::commands::delete_confirmed(&client, &format!("/api/v1/teams/{tid}/members/{uid}"), "remove team member", yes).await?;
                    println!("Removed member {uid}");
                }
                other => bail!("unknown team member action '{other}' - role|remove"),
            }
        }
        Some("invite") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let action = rest.first().cloned().unwrap_or_else(|| "list".into());
            match action.as_str() {
                "list" | "ls" => {
                    let tid = rest.get(1).context("usage: runway team invite list <team-id>")?;
                    let res = client.get(&format!("/api/v1/teams/{tid}/invites")).await?;
                    if json { return print(&res); }
                    for i in res["invites"].as_array().cloned().unwrap_or_default() {
                        println!("{}  {}  {}  {}", i["id"].as_str().unwrap_or("?"), i["email"].as_str().unwrap_or("?"), i["role"].as_str().unwrap_or("?"), i["status"].as_str().unwrap_or("?"));
                    }
                }
                "create" => {
                    let tid = rest.get(1).context("usage: runway team invite create <team-id> --email E [--role R]")?.clone();
                    let email = take(&mut rest, "--email").context("--email required")?;
                    let role = take(&mut rest, "--role").unwrap_or_else(|| "member".into());
                    let res = client.post(&format!("/api/v1/teams/{tid}/invites"), &json!({ "email": email, "role": role })).await?;
                    if json { return print(&res); }
                    println!("Invited {email}");
                }
                "revoke" | "delete" | "rm" => {
                    let yes = strip(&mut rest, "--yes");
                    let tid = rest.get(1).context("usage: runway team invite revoke <team-id> <invite-id> --yes")?.clone();
                    let iid = rest.get(2).context("invite id required")?.clone();
                    crate::commands::confirm_danger(&iid, "revoke invite", yes)?;
                    crate::commands::delete_confirmed(&client, &format!("/api/v1/teams/{tid}/invites/{iid}"), "revoke invite", yes).await?;
                    println!("Revoked invite {iid}");
                }
                "show" | "preview" => {
                    let iid = rest.get(1).context("usage: runway team invite show <invite-id>")?;
                    let res = client.get(&format!("/api/v1/invites/{iid}")).await?;
                    if json { return print(&res); }
                    println!("{} -> {} ({})", res["team_name"].as_str().unwrap_or("?"), res["email"].as_str().unwrap_or("?"), res["role"].as_str().unwrap_or("?"));
                }
                "accept" => {
                    let iid = rest.get(1).context("usage: runway team invite accept <invite-id>")?;
                    let res = client.post(&format!("/api/v1/invites/{iid}/accept"), &json!({})).await?;
                    if json { return print(&res); }
                    println!("Accepted invite {iid}");
                }
                other => bail!("unknown team invite action '{other}' - list|create|revoke|show|accept"),
            }
        }
        Some("cloudflare") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let action = rest.first().cloned().unwrap_or_else(|| "status".into());
            let tid = rest.get(1).context("usage: runway team cloudflare status|connect|disconnect|zones <team-id>")?.clone();
            let base = format!("/api/v1/teams/{tid}/cloudflare");
            match action.as_str() {
                "status" => {
                    let res = client.get(&base).await?;
                    if json { return print(&res); }
                    println!("connected: {}", res["connected"].as_bool().unwrap_or(false));
                    if res["connected"].as_bool() == Some(true) {
                        println!("account: {} ({})\ntunnel: {}", res["account_name"].as_str().unwrap_or("-"), res["account_id"].as_str().unwrap_or("-"), res["tunnel_id"].as_str().unwrap_or("-"));
                    }
                }
                "connect" => {
                    let token = if strip(&mut rest, "--token-stdin") {
                        use std::io::Read;
                        let mut raw = String::new();
                        std::io::stdin().read_to_string(&mut raw)?;
                        raw.trim().to_string()
                    } else {
                        std::env::var("CLOUDFLARE_API_TOKEN").context("pass --token-stdin or set CLOUDFLARE_API_TOKEN (never pass tokens as arguments)")?
                    };
                    let account_id = take(&mut rest, "--account-id");
                    let res = client.post(&format!("{base}/connect"), &json!({ "api_token": token, "account_id": account_id })).await?;
                    if json { return print(&res); }
                    println!("Cloudflare connected for team {tid}");
                }
                "disconnect" => {
                    let yes = strip(&mut rest, "--yes");
                    crate::commands::confirm_danger(&tid, "disconnect Cloudflare tunnel", yes)?;
                    crate::commands::delete_confirmed(&client, &base, "disconnect Cloudflare tunnel", yes).await?;
                    println!("Cloudflare disconnected for team {tid}");
                }
                "zones" => {
                    let res = client.get(&format!("{base}/zones")).await?;
                    if json { return print(&res); }
                    for z in res["zones"].as_array().cloned().unwrap_or_default() {
                        println!("{}  {}", z["id"].as_str().unwrap_or("?"), z["name"].as_str().unwrap_or("?"));
                    }
                }
                other => bail!("unknown team cloudflare action '{other}' - status|connect|disconnect|zones"),
            }
        }
        Some(other) => bail!("unknown team action '{other}' - list|show|create|update|delete|usage|kern|member|invite|cloudflare"),
    }
    Ok(())
}

/// `runway key <verb>` - scoped API keys (read-only by default).
pub async fn key(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("key", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let client = Client::from_config()?;
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = client.get("/api/v1/keys").await?;
            if json {
                return print(&res);
            }
            for k in res["keys"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {}  scopes={} project={} last_connected={}",
                    k["id"].as_str().unwrap_or("?"),
                    k["name"].as_str().unwrap_or("?"),
                    k["scopes"]
                        .as_array()
                        .map(|a| a
                            .iter()
                            .filter_map(|v| v.as_str())
                            .collect::<Vec<_>>()
                            .join(","))
                        .unwrap_or_default(),
                    k["project_id"].as_str().unwrap_or("all"),
                    k["last_connected_at"].as_str().unwrap_or("-")
                );
            }
        }
        Some("create") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let name = rest
                .first()
                .context("usage: runway key create <name> [--project ID] [--scopes read,deploy]")?
                .clone();
            let project_id = take(&mut rest, "--project");
            let scopes: Vec<String> = take(&mut rest, "--scopes")
                .unwrap_or_else(|| "read".into())
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect();
            let res = client
                .post(
                    "/api/v1/keys",
                    &json!({ "name": name, "project_id": project_id, "scopes": scopes }),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("id: {}", res["id"].as_str().unwrap_or("?"));
            println!("scopes: {}", scopes.join(","));
            println!(
                "TOKEN: {} (shown once)",
                res["token"].as_str().unwrap_or("?")
            );
        }
        Some("revoke") | Some("delete") | Some("rm") => {
            let yes = strip(&mut args, "--yes");
            let id = args
                .get(1)
                .context("usage: runway key revoke <id> --yes")?
                .clone();
            crate::commands::confirm_danger(&id, "revoke API key", yes)?;
            crate::commands::delete_confirmed(
                &client,
                &format!("/api/v1/keys/{id}"),
                "revoke API key",
                yes,
            )
            .await?;
            println!("Revoked API key {id}");
        }
        Some(other) => bail!("unknown key action '{other}' - list|create|revoke"),
    }
    Ok(())
}

/// `runway hook <verb>` - deploy hooks.
pub async fn hook(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("hook", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let yes = strip(&mut args, "--yes");
    let client = Client::from_config()?;
    let linked = linked_project(&client, &mut args)?;
    let base = format!("/api/v1/projects/{linked}/hooks");
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = client.get(&base).await?;
            if json {
                return print(&res);
            }
            for h in res["hooks"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {}  branch={}  {}",
                    h["id"].as_str().unwrap_or("?"),
                    h["name"].as_str().unwrap_or("?"),
                    h["branch"].as_str().unwrap_or("-"),
                    h["url"].as_str().unwrap_or("-")
                );
            }
        }
        Some("create") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let name = take(&mut rest, "--name");
            let branch = take(&mut rest, "--branch");
            let res = client
                .post(&base, &json!({ "name": name, "branch": branch }))
                .await?;
            if json {
                return print(&res);
            }
            println!("Hook {} created", res["hook"]["id"].as_str().unwrap_or("?"));
            println!("URL: {} (shown once)", res["url"].as_str().unwrap_or("?"));
        }
        Some("delete") | Some("rm") => {
            let id = args
                .get(1)
                .context("usage: runway hook delete <hook-id> --yes")?
                .clone();
            crate::commands::confirm_danger(&id, "delete deploy hook", yes)?;
            crate::commands::delete_confirmed(
                &client,
                &format!("{base}/{id}"),
                "delete deploy hook",
                yes,
            )
            .await?;
            println!("Deleted deploy hook {id}");
        }
        Some(other) => bail!("unknown hook action '{other}' - list|create|delete"),
    }
    Ok(())
}

/// `runway webhook <verb>` - project or team outbound webhooks.
pub async fn webhook(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("webhook", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let yes = strip(&mut args, "--yes");
    let team_mode = strip(&mut args, "--team");
    let client = Client::from_config()?;
    let owner = if team_mode {
        if let Some(id) = take(&mut args, "--id") {
            id
        } else {
            let idx = args
                .iter()
                .enumerate()
                .filter(|(_, a)| !a.starts_with('-'))
                .nth(1)
                .map(|(i, _)| i)
                .context("pass team id as positional or --id")?;
            args.remove(idx)
        }
    } else {
        let mut tmp = args.clone();
        let linked = linked_project(&client, &mut tmp)?;
        args = tmp;
        linked
    };
    let base = if team_mode {
        format!("/api/v1/teams/{owner}/webhooks")
    } else {
        format!("/api/v1/projects/{owner}/webhooks")
    };
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = client.get(&base).await?;
            if json {
                return print(&res);
            }
            for w in res["webhooks"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {}  {}  {}",
                    w["id"].as_str().unwrap_or("?"),
                    w["name"].as_str().unwrap_or("?"),
                    w["url"].as_str().unwrap_or("?"),
                    w["status"].as_str().unwrap_or("active")
                );
            }
        }
        Some("create") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let name = take(&mut rest, "--name").context("--name required")?;
            let url = take(&mut rest, "--url").context("--url required")?;
            let secret = take(&mut rest, "--secret");
            let events: Option<Vec<String>> = take(&mut rest, "--events").map(|s| {
                s.split(',')
                    .map(|v| v.trim().to_string())
                    .filter(|v| !v.is_empty())
                    .collect()
            });
            let project_ids: Option<Vec<String>> = if team_mode {
                take(&mut rest, "--project-ids").map(|s| {
                    s.split(',')
                        .map(|v| v.trim().to_string())
                        .filter(|v| !v.is_empty())
                        .collect()
                })
            } else {
                None
            };
            let mut body = json!({ "name": name, "url": url, "secret": secret, "events": events });
            if team_mode {
                body["project_ids"] = json!(project_ids);
            }
            let res = client.post(&base, &body).await?;
            if json {
                return print(&res);
            }
            println!("Webhook {} created", res["id"].as_str().unwrap_or("?"));
        }
        Some("delete") | Some("rm") => {
            let id = args
                .get(1)
                .context("usage: runway webhook delete <webhook-id> --yes")?
                .clone();
            crate::commands::confirm_danger(&id, "delete webhook", yes)?;
            crate::commands::delete_confirmed(
                &client,
                &format!("{base}/{id}"),
                "delete webhook",
                yes,
            )
            .await?;
            println!("Deleted webhook {id}");
        }
        Some(other) => bail!("unknown webhook action '{other}' - list|create|delete"),
    }
    Ok(())
}

/// `runway redirect <verb>` - redirect rules.
pub async fn redirect(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("redirect", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let yes = strip(&mut args, "--yes");
    let client = Client::from_config()?;
    let linked = linked_project(&client, &mut args)?;
    let base = format!("/api/v1/projects/{linked}/redirects");
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = client.get(&base).await?;
            if json {
                return print(&res);
            }
            for r in res["redirect_rules"]
                .as_array()
                .cloned()
                .unwrap_or_default()
            {
                println!(
                    "{}  {} -> {} [{}]{}",
                    r["id"].as_str().unwrap_or("?"),
                    r["source_path"].as_str().unwrap_or("?"),
                    r["target_url"].as_str().unwrap_or("?"),
                    r["status_code"],
                    if r["enabled"].as_bool() == Some(true) {
                        ""
                    } else {
                        " disabled"
                    }
                );
            }
        }
        Some("create") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let source = take(&mut rest, "--source")
                .or_else(|| rest.first().cloned())
                .context("--source required")?;
            let target = take(&mut rest, "--target").context("--target required")?;
            let status: i32 = take(&mut rest, "--status")
                .unwrap_or_else(|| "301".into())
                .parse()
                .context("--status must be an integer")?;
            let res = client
                .post(
                    &base,
                    &json!({ "source_path": source, "target_url": target, "status_code": status }),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("Redirect {} created", res["id"].as_str().unwrap_or("?"));
        }
        Some("update") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let rid = rest.first().context("usage: runway redirect update <id> [--target URL] [--status N] [--enable|--disable]")?.clone();
            let mut body = serde_json::Map::new();
            if let Some(t) = take(&mut rest, "--target") {
                body.insert("target_url".into(), json!(t));
            }
            if let Some(s) = take(&mut rest, "--source") {
                body.insert("source_path".into(), json!(s));
            }
            if let Some(s) = take(&mut rest, "--status") {
                body.insert(
                    "status_code".into(),
                    json!(s.parse::<i32>().context("--status must be an integer")?),
                );
            }
            if strip(&mut rest, "--enable") {
                body.insert("enabled".into(), json!(true));
            }
            if strip(&mut rest, "--disable") {
                body.insert("enabled".into(), json!(false));
            }
            anyhow::ensure!(
                !body.is_empty(),
                "pass --target, --source, --status, --enable or --disable"
            );
            let res = client
                .patch(&format!("{base}/{rid}"), &Value::Object(body))
                .await?;
            if json {
                return print(&res);
            }
            println!("Redirect {rid} updated");
        }
        Some("delete") | Some("rm") => {
            let rid = args
                .get(1)
                .context("usage: runway redirect delete <id> --yes")?
                .clone();
            crate::commands::confirm_danger(&rid, "delete redirect", yes)?;
            crate::commands::delete_confirmed(
                &client,
                &format!("{base}/{rid}"),
                "delete redirect",
                yes,
            )
            .await?;
            println!("Deleted redirect {rid}");
        }
        Some(other) => bail!("unknown redirect action '{other}' - list|create|update|delete"),
    }
    Ok(())
}

/// `runway storage <verb>` - team storage.
pub async fn storage(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("storage", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let yes = strip(&mut args, "--yes");
    let client = Client::from_config()?;
    let action = args.first().cloned().unwrap_or_else(|| "list".into());
    match action.as_str() {
        "list" | "ls" => {
            let tid = args
                .get(1)
                .context("usage: runway storage list <team-id>")?
                .clone();
            let res = client.get(&format!("/api/v1/teams/{tid}/storage")).await?;
            if json {
                return print(&res);
            }
            for s in res["storage"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {}  {}  {}  {}",
                    s["id"].as_str().unwrap_or("?"),
                    s["name"].as_str().unwrap_or("?"),
                    s["type"].as_str().unwrap_or("?"),
                    s["status"].as_str().unwrap_or("?"),
                    s["engine"].as_str().unwrap_or("?")
                );
            }
        }
        "show" | "get" => {
            let tid = args
                .get(1)
                .context("usage: runway storage show <team-id> <storage-id>")?
                .clone();
            let sid = args.get(2).context("storage id required")?.clone();
            let res = client
                .get(&format!("/api/v1/teams/{tid}/storage/{sid}"))
                .await?;
            if json {
                return print(&res);
            }
            println!("{}", serde_json::to_string_pretty(&res)?);
        }
        "create" => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let tid = rest.first().context("usage: runway storage create <team-id> --name N --type database|volume|kv|queue [--engine E]")?.clone();
            let name = take(&mut rest, "--name").context("--name required")?;
            let ty = take(&mut rest, "--type").context("--type required")?;
            let engine = take(&mut rest, "--engine");
            let res = client
                .post(
                    &format!("/api/v1/teams/{tid}/storage"),
                    &json!({ "name": name, "type": ty, "engine": engine }),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("Storage {} provisioning", res["id"].as_str().unwrap_or("?"));
        }
        "delete" | "rm" => {
            let tid = args
                .get(1)
                .context("usage: runway storage delete <team-id> <storage-id> --yes")?
                .clone();
            let sid = args.get(2).context("storage id required")?.clone();
            crate::commands::confirm_danger(&sid, "delete storage", yes)?;
            crate::commands::delete_confirmed(
                &client,
                &format!("/api/v1/teams/{tid}/storage/{sid}?confirm=true"),
                "delete storage",
                yes,
            )
            .await?;
            println!("Deleted storage {sid}");
        }
        "reset" => {
            let tid = args
                .get(1)
                .context("usage: runway storage reset <team-id> <storage-id> --yes")?
                .clone();
            let sid = args.get(2).context("storage id required")?.clone();
            crate::commands::confirm_danger(&sid, "reset storage", yes)?;
            let res = client
                .post(
                    &format!("/api/v1/teams/{tid}/storage/{sid}/reset"),
                    &json!({}),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("Reset queued for storage {sid}");
        }
        "link" => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let tid = rest
                .first()
                .context("usage: runway storage link <team-id> <storage-id> --project P")?
                .clone();
            let sid = rest.get(1).context("storage id required")?.clone();
            let pid = take(&mut rest, "--project").context("--project required")?;
            let envs: Option<Vec<String>> = take(&mut rest, "--environment-ids").map(|s| {
                s.split(',')
                    .map(|v| v.trim().to_string())
                    .filter(|v| !v.is_empty())
                    .collect()
            });
            let res = client
                .post(
                    &format!("/api/v1/teams/{tid}/storage/{sid}/link"),
                    &json!({ "project_id": pid, "environment_ids": envs }),
                )
                .await?;
            if json {
                return print(&res);
            }
            println!("Linked storage {sid} to project {pid}");
        }
        "unlink" => {
            let tid = args
                .get(1)
                .context("usage: runway storage unlink <team-id> <storage-id> <project-id> --yes")?
                .clone();
            let sid = args.get(2).context("storage id required")?.clone();
            let pid = args.get(3).context("project id required")?.clone();
            crate::commands::confirm_danger(&format!("{sid}/{pid}"), "unlink storage", yes)?;
            crate::commands::delete_confirmed(
                &client,
                &format!("/api/v1/teams/{tid}/storage/{sid}/link/{pid}"),
                "unlink storage",
                yes,
            )
            .await?;
            println!("Unlinked storage {sid} from project {pid}");
        }
        other => {
            bail!("unknown storage action '{other}' - list|show|create|delete|reset|link|unlink")
        }
    }
    Ok(())
}

/// `runway notification list|read [id]`
pub async fn notification(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("notification", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let yes = strip(&mut args, "--yes");
    let client = Client::from_config()?;
    match args.first().map(String::as_str) {
        None | Some("list") | Some("ls") => {
            let res = client.get("/api/v1/notifications").await?;
            if json {
                return print(&res);
            }
            for n in res["notifications"].as_array().cloned().unwrap_or_default() {
                println!(
                    "{}  {:<6}  {}  {}",
                    n["id"],
                    if n["read"].as_bool() == Some(true) {
                        "read"
                    } else {
                        "unread"
                    },
                    n["title"].as_str().unwrap_or("?"),
                    n["created_at"].as_str().unwrap_or("")
                );
            }
            println!("unread: {}", res["unread"]);
        }
        Some("read") | Some("mark-read") => {
            let id = args.get(1).and_then(|v| v.parse::<i64>().ok());
            confirm_or_bail(
                yes,
                &format!(
                    "would mark {} notification(s) read",
                    if id.is_some() { "1" } else { "all" }
                ),
                "mark notifications read",
            )?;
            let body = match id {
                Some(id) => json!({ "id": id }),
                None => json!({}),
            };
            let res = client
                .post("/api/v1/notifications/mark-read", &body)
                .await?;
            if json {
                return print(&res);
            }
            println!("Marked read");
        }
        Some(other) => bail!("unknown notification action '{other}' - list|read"),
    }
    Ok(())
}

/// `runway git <verb>` - provider connections and GitHub App status.
pub async fn git(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("git", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let yes = strip(&mut args, "--yes");
    let client = Client::from_config()?;
    match args.first().map(String::as_str) {
        None | Some("connections") | Some("list") => {
            let provider = args.get(1).context("usage: runway git connections <provider>")?;
            let res = client.get(&format!("/api/v1/git/{provider}/connections")).await?;
            if json { return print(&res); }
            for c in res["connections"].as_array().cloned().unwrap_or_default() {
                println!("{}  {}  {}  {}", c["id"], c["username"].as_str().unwrap_or("-"), c["base_url"].as_str().unwrap_or("-"), c["created_at"].as_str().unwrap_or(""));
            }
        }
        Some("connect") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let provider = rest.first().context("usage: runway git connect <provider> --base-url URL --token-stdin|RUNWAY_GIT_TOKEN")?.clone();
            let base_url = take(&mut rest, "--base-url");
            let workspace = take(&mut rest, "--workspace");
            let token = if strip(&mut rest, "--token-stdin") {
                use std::io::Read;
                let mut raw = String::new();
                std::io::stdin().read_to_string(&mut raw)?;
                raw.trim().to_string()
            } else {
                std::env::var("RUNWAY_GIT_TOKEN").context("pass --token-stdin or set RUNWAY_GIT_TOKEN (never pass tokens as arguments)")?
            };
            let res = client.post(&format!("/api/v1/git/{provider}/connect"), &json!({ "base_url": base_url, "workspace": workspace, "token": token })).await?;
            if json { return print(&res); }
            println!("Connected {provider}: {}", res["connection"]["id"].as_str().unwrap_or("?"));
        }
        Some("disconnect") | Some("delete") => {
            let provider = args.get(1).context("usage: runway git disconnect <provider> <connection-id> --yes")?.clone();
            let id = args.get(2).context("connection id required")?.clone();
            crate::commands::confirm_danger(&id, "disconnect git provider", yes)?;
            crate::commands::delete_confirmed(&client, &format!("/api/v1/git/{provider}/connections/{id}"), "disconnect git provider", yes).await?;
            println!("Deleted connection {id}");
        }
        Some("repos") => {
            let provider = args.get(1).context("usage: runway git repos <provider> <connection-id>")?.clone();
            let id = args.get(2).context("connection id required")?.clone();
            let res = client.get(&format!("/api/v1/git/{provider}/connections/{id}/repos")).await?;
            if json { return print(&res); }
            for r in res["repositories"].as_array().cloned().unwrap_or_default() {
                println!("{}  {}", r["id"], r["full_name"].as_str().unwrap_or("?"));
            }
        }
        Some("branches") => {
            let provider = args.get(1).context("usage: runway git branches <provider> <connection-id> <owner/repo>")?.clone();
            let id = args.get(2).context("connection id required")?.clone();
            let full = args.get(3).context("owner/repo required")?.clone();
            let res = client.get(&format!("/api/v1/git/{provider}/connections/{id}/branches/{full}")).await?;
            if json { return print(&res); }
            for b in res["branches"].as_array().cloned().unwrap_or_default() {
                println!("{}", b.as_str().unwrap_or("?"));
            }
        }
        Some("github-app") => match args.get(1).map(String::as_str) {
            Some("status") | None => {
                let res = client.get("/api/v1/github/app/status").await?;
                if json { return print(&res); }
                println!("configured: {} ({})", res["configured"].as_bool().unwrap_or(false), res["source"].as_str().unwrap_or("-"));
                println!("install: {}", res["install_url"].as_str().unwrap_or("-"));
            }
            Some("register") => {
                let res = client.get("/api/v1/github/app/register").await?;
                if json { return print(&res); }
                println!("Open {} and submit this manifest:", res["url"].as_str().unwrap_or("https://github.com/settings/apps/new"));
                println!("{}", serde_json::to_string_pretty(&res["manifest"])?);
            }
            Some(other) => bail!("unknown github-app action '{other}' - status|register"),
        },
        Some("installations") => {
            let res = client.get("/api/v1/github/installations").await?;
            if json { return print(&res); }
            for i in res["installations"].as_array().cloned().unwrap_or_default() {
                println!("{}  {}", i["id"], i["account"].as_str().unwrap_or("?"));
            }
        }
        Some("installation-repos") => {
            let id = args.get(1).context("usage: runway git installation-repos <installation-id>")?;
            let res = client.get(&format!("/api/v1/github/installations/{id}/repos")).await?;
            if json { return print(&res); }
            for r in res["repositories"].as_array().cloned().unwrap_or_default() {
                println!("{}  {}", r["id"], r["full_name"].as_str().unwrap_or("?"));
            }
        }
        Some(other) => bail!("unknown git action '{other}' - connections|connect|disconnect|repos|branches|github-app|installations|installation-repos"),
    }
    Ok(())
}

/// `runway admin <area> <verb>` - instance administration.
pub async fn admin(mut args: Vec<String>) -> anyhow::Result<()> {
    if print_noun_help("admin", &args) {
        return Ok(());
    }
    let json = strip(&mut args, "--json");
    let yes = strip(&mut args, "--yes");
    let client = Client::from_config()?;
    match args.first().map(String::as_str) {
        Some("allowlist") => match args.get(1).map(String::as_str) {
            None | Some("list") | Some("ls") => {
                let res = client.get("/api/v1/admin/allowlist").await?;
                if json {
                    return print(&res);
                }
                for r in res["rules"].as_array().cloned().unwrap_or_default() {
                    println!(
                        "{}  {}:{}",
                        r["id"],
                        r["type"].as_str().unwrap_or("?"),
                        r["value"].as_str().unwrap_or("?")
                    );
                }
            }
            Some("add") => {
                let mut rest: Vec<String> = args.iter().skip(2).cloned().collect();
                let kind = take(&mut rest, "--type").unwrap_or_else(|| "email".into());
                let value = take(&mut rest, "--value")
                    .or_else(|| rest.first().cloned())
                    .context("--value required")?;
                let res = client
                    .post(
                        "/api/v1/admin/allowlist",
                        &json!({ "type": kind, "value": value }),
                    )
                    .await?;
                if json {
                    return print(&res);
                }
                println!("Added allowlist rule {}", res["id"]);
            }
            Some("remove") | Some("delete") | Some("rm") => {
                let id = args
                    .get(2)
                    .context("usage: runway admin allowlist remove <id> --yes")?
                    .clone();
                crate::commands::confirm_danger(&id, "remove allowlist rule", yes)?;
                crate::commands::delete_confirmed(
                    &client,
                    &format!("/api/v1/admin/allowlist/{id}"),
                    "remove allowlist rule",
                    yes,
                )
                .await?;
                println!("Removed allowlist rule {id}");
            }
            Some(other) => bail!("unknown allowlist action '{other}' - list|add|remove"),
        },
        Some("jobs") => match args.get(1).map(String::as_str) {
            None | Some("list") | Some("ls") => {
                let mut rest: Vec<String> = args.iter().skip(2).cloned().collect();
                let status = take(&mut rest, "--status");
                let limit = take(&mut rest, "--limit");
                let mut path = "/api/v1/admin/jobs".to_string();
                let mut params = Vec::new();
                if let Some(s) = status {
                    params.push(format!("status={}", esc(&s)));
                }
                if let Some(l) = limit {
                    params.push(format!("limit={}", esc(&l)));
                }
                if !params.is_empty() {
                    path.push('?');
                    path.push_str(&params.join("&"));
                }
                let res = client.get(&path).await?;
                if json {
                    return print(&res);
                }
                for j in res["jobs"].as_array().cloned().unwrap_or_default() {
                    println!(
                        "{}  {:<20}  {}  attempts={}",
                        j["id"],
                        j["kind"].as_str().unwrap_or("?"),
                        j["status"].as_str().unwrap_or("?"),
                        j["attempts"]
                    );
                }
            }
            Some("prune") => {
                let status = args
                    .get(2)
                    .context("usage: runway admin jobs prune <done|failed|canceled> --yes")?
                    .clone();
                crate::commands::confirm_danger(&status, "prune jobs", yes)?;
                crate::commands::delete_confirmed(
                    &client,
                    &format!("/api/v1/admin/jobs?status={}", esc(&status)),
                    "prune jobs",
                    yes,
                )
                .await?;
                println!("Pruned {status} jobs");
            }
            Some("retry") => {
                let id = args
                    .get(2)
                    .context("usage: runway admin jobs retry <job-id>")?;
                let res = client
                    .post(&format!("/api/v1/admin/jobs/{id}/retry"), &json!({}))
                    .await?;
                if json {
                    return print(&res);
                }
                println!("Requeued job {id}");
            }
            Some(other) => bail!("unknown jobs action '{other}' - list|prune|retry"),
        },
        Some("system") => {
            let res = client.get("/api/v1/admin/system").await?;
            if json {
                return print(&res);
            }
            println!("{}", serde_json::to_string_pretty(&res)?);
        }
        Some("nodes") => {
            let mut rest: Vec<String> = args.iter().skip(1).cloned().collect();
            let action = rest.first().cloned().unwrap_or_else(|| "list".into());
            match action.as_str() {
                "list" | "ls" => {
                    let res = client.get("/api/v1/admin/nodes").await?;
                    if json { return print(&res); }
                    for n in res["nodes"].as_array().cloned().unwrap_or_default() {
                        println!("{}  {:<16}  {}  {}", n["id"].as_str().unwrap_or("?"), n["name"].as_str().unwrap_or("?"), n["status"].as_str().unwrap_or("?"), n["docker_url"].as_str().unwrap_or("?"));
                    }
                }
                "add" => {
                    let name = take(&mut rest, "--name").context("--name required")?;
                    let host = take(&mut rest, "--host").context("--host required")?;
                    let docker_url = take(&mut rest, "--docker-url").context("--docker-url required")?;
                    let labels: Vec<String> = take(&mut rest, "--labels").map(|s| s.split(',').map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect()).unwrap_or_default();
                    let max_deployments = take(&mut rest, "--max-deployments").and_then(|v| v.parse::<i32>().ok());
                    let res = client.post("/api/v1/admin/nodes", &json!({ "name": name, "host": host, "docker_url": docker_url, "labels": labels, "max_deployments": max_deployments })).await?;
                    if json { return print(&res); }
                    println!("Node {} created", res["id"].as_str().unwrap_or("?"));
                }
                "remove" | "delete" | "rm" => {
                    let id = rest.get(1).context("usage: runway admin nodes remove <id> --yes")?.clone();
                    crate::commands::confirm_danger(&id, "remove node", yes)?;
                    crate::commands::delete_confirmed(&client, &format!("/api/v1/admin/nodes/{id}"), "remove node", yes).await?;
                    println!("Removed node {id}");
                }
                "health" => {
                    let id = rest.get(1).context("usage: runway admin nodes health <id>")?;
                    let res = client.post(&format!("/api/v1/admin/nodes/{id}/health"), &json!({})).await?;
                    if json { return print(&res); }
                    println!("{}: {}", res["name"].as_str().unwrap_or(id), res["status"].as_str().unwrap_or("?"));
                }
                "approve" => {
                    let id = rest.get(1).context("usage: runway admin nodes approve <id>")?;
                    let res = client.post(&format!("/api/v1/admin/nodes/{id}/approve"), &json!({})).await?;
                    if json { return print(&res); }
                    println!("{}: {}", res["name"].as_str().unwrap_or(id), res["status"].as_str().unwrap_or("?"));
                }
                "tls" => {
                    let sub = rest.get(1).context("usage: runway admin nodes tls set|clear <id>")?.clone();
                    let id = rest.get(2).context("node id required")?.clone();
                    match sub.as_str() {
                        "set" => {
                            let res = client.post(&format!("/api/v1/admin/nodes/{id}/tls"), &json!({})).await?;
                            if json { return print(&res); }
                            println!("Provisioned TLS for node {id} (bundle contains private material; handle as secrets)");
                        }
                        "clear" => {
                            crate::commands::confirm_danger(&id, "clear node TLS", yes)?;
                            crate::commands::delete_confirmed(&client, &format!("/api/v1/admin/nodes/{id}/tls"), "clear node TLS", yes).await?;
                            println!("Cleared TLS for node {id}");
                        }
                        other => bail!("unknown tls action '{other}' - set|clear"),
                    }
                }
                "tokens" => {
                    let sub = rest.get(1).context("usage: runway admin nodes tokens create|list|revoke")?.clone();
                    match sub.as_str() {
                        "list" | "ls" => {
                            let res = client.get("/api/v1/admin/nodes/tokens").await?;
                            if json { return print(&res); }
                            for t in res["tokens"].as_array().cloned().unwrap_or_default() {
                                println!("{}  {}  expires={}  revoked={}", t["id"].as_str().unwrap_or("?"), t["name"].as_str().unwrap_or("-"), t["expires_at"].as_str().unwrap_or("?"), t["revoked"].as_bool().unwrap_or(false));
                            }
                        }
                        "create" => {
                            let name = take(&mut rest, "--name").unwrap_or_else(|| "node".into());
                            let hours: i64 = take(&mut rest, "--expires-hours").unwrap_or_else(|| "24".into()).parse().context("--expires-hours must be an integer")?;
                            let res = client.post("/api/v1/admin/nodes/tokens", &json!({ "name": name, "expires_hours": hours })).await?;
                            if json { return print(&res); }
                            println!("ENROLL TOKEN: {} (shown once, expires in {hours}h)", res["token"].as_str().unwrap_or("?"));
                        }
                        "revoke" | "rm" => {
                            let id = rest.get(2).context("usage: runway admin nodes tokens revoke <id> --yes")?.clone();
                            crate::commands::confirm_danger(&id, "revoke node token", yes)?;
                            crate::commands::delete_confirmed(&client, &format!("/api/v1/admin/nodes/tokens/{id}"), "revoke node token", yes).await?;
                            println!("Revoked node token {id}");
                        }
                        other => bail!("unknown tokens action '{other}' - list|create|revoke"),
                    }
                }
                other => bail!("unknown admin nodes action '{other}' - list|add|remove|health|approve|tls|tokens"),
            }
        }
        Some(other) => bail!("unknown admin area '{other}' - allowlist|jobs|system|nodes"),
        None => bail!("usage: runway admin allowlist|jobs|system|nodes ..."),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_toml_merge_preserves_other_tables_and_is_idempotent() {
        let old = "model = \"gpt-5\"\n\n[other]\nvalue = 1\n";
        let block = "command = \"runway\"\nargs = [\"mcp\", \"serve\"]\nenv = { RUNWAY_PROFILE = \"work\" }\n";
        let first = merge_codex_toml(old, block);
        assert!(first.contains("model = \"gpt-5\""));
        assert!(first.contains("[other]\nvalue = 1"));
        assert!(first.contains("[mcp_servers.runway]\ncommand = \"runway\""));
        let second = merge_codex_toml(&first, block);
        assert_eq!(second, first, "repeat install must be idempotent");
        assert_eq!(second.matches("[mcp_servers.runway]").count(), 1);
    }
}

#[cfg(test)]
mod help_tests {
    use super::*;

    #[test]
    fn every_noun_has_help_text_and_help_is_detected() {
        for noun in [
            "profile",
            "mcp",
            "project",
            "deployment",
            "team",
            "key",
            "hook",
            "webhook",
            "redirect",
            "storage",
            "notification",
            "git",
            "admin",
        ] {
            let text = noun_help(noun).expect("help text");
            assert!(text.contains(&format!("runway {noun}")), "{noun}: {text}");
        }
        assert!(noun_help("project")
            .unwrap()
            .contains("Usage: runway project"));
    }
}
