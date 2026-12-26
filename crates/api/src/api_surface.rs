//! Checked-in API operation inventory, OpenAPI document, and coverage map.
//!
//! `api_surface.json` is the single source of truth for every HTTP route
//! decision: its CLI command, its MCP tool, or a deliberate design
//! exclusion. Tests parse `lib.rs` and fail when the router gains an
//! operation without a decision, or when `docs/openapi.json` /
//! `docs/api-coverage.md` drift from this source.

use std::collections::BTreeMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

const SURFACE_JSON: &str = include_str!("api_surface.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Operation {
    pub method: String,
    pub path: String,
    pub summary: String,
    #[serde(default)]
    pub cli: String,
    #[serde(default)]
    pub mcp: String,
    #[serde(default)]
    pub excluded: String,
}

impl Operation {
    pub fn decision(&self) -> String {
        if !self.excluded.is_empty() {
            format!("excluded: {}", self.excluded)
        } else if !self.cli.is_empty() && !self.mcp.is_empty() {
            "covered: CLI and MCP".into()
        } else if !self.cli.is_empty() {
            "covered: CLI (human/credential surface)".into()
        } else if !self.mcp.is_empty() {
            "covered: MCP".into()
        } else {
            "unmapped".into()
        }
    }
}

pub fn operations() -> &'static [Operation] {
    static OPS: OnceLock<Vec<Operation>> = OnceLock::new();
    OPS.get_or_init(|| {
        serde_json::from_str(SURFACE_JSON).expect("crates/api/src/api_surface.json is valid")
    })
}

fn openapi_path(path: &str) -> String {
    path.replace("{*", "{")
}

fn tag_for(path: &str) -> &'static str {
    if path.starts_with("/_runway") {
        return "service-plane";
    }
    if !path.starts_with("/api/") {
        return "platform";
    }
    let rest = path
        .strip_prefix("/api/v1/")
        .or_else(|| path.strip_prefix("/api/"))
        .unwrap_or(path);
    match rest.split('/').next().unwrap_or("") {
        "auth" => "auth",
        "admin" => "admin",
        "git" | "github" | "gitea" | "forgejo" | "gitlab" | "bitbucket" => "git",
        "projects" => "projects",
        "deployments" | "deploy" | "deploy-hook" | "events" => "deployments",
        "teams" | "invites" => "teams",
        "audit" => "audit",
        "notifications" => "notifications",
        "storage" => "storage",
        "keys" => "keys",
        "mcp" => "mcp",
        "users" => "auth",
        "status" => "status",
        "rum" => "rum",
        "openapi.json" => "platform",
        _ => "platform",
    }
}

fn is_public(path: &str) -> bool {
    matches!(
        path,
        "/health"
            | "/llms.txt"
            | "/llms-full.txt"
            | "/docs.json"
            | "/api/v1/openapi.json"
            | "/install-node.sh"
            | "/runway-toolbar-handshake.js"
    ) || path.starts_with("/api/auth/")
        || path.starts_with("/api/avatars/")
        || path.starts_with("/api/v1/status/")
        || path.ends_with("/webhook")
        || path == "/api/deploy-hook/{token}"
        || path == "/api/v1/nodes/checkin"
        || path == "/_runway-rum"
        || path == "/api/v1/rum"
        || path == "/api/deploy"
        || path.starts_with("/_runway")
}

/// Build the OpenAPI 3.1 document served at `/api/v1/openapi.json` and
/// checked in as `docs/openapi.json`.
pub fn openapi_document() -> Value {
    let ops = operations();
    let mut paths: BTreeMap<String, Map<String, Value>> = BTreeMap::new();
    let mut tag_names: std::collections::BTreeSet<&'static str> = std::collections::BTreeSet::new();
    for op in ops {
        let tag = tag_for(&op.path);
        tag_names.insert(tag);
        let method = op.method.to_ascii_lowercase();
        let mut operation = json!({
            "operationId": operation_id(op),
            "summary": op.summary,
            "tags": [tag],
            "responses": { "200": { "description": "OK" } },
            "x-runway-cli": if op.cli.is_empty() { Value::Null } else { json!(op.cli) },
            "x-runway-mcp": if op.mcp.is_empty() { Value::Null } else { json!(op.mcp) },
            "x-runway-excluded": if op.excluded.is_empty() { Value::Null } else { json!(op.excluded) },
        });
        if is_public(&op.path) {
            operation["security"] = json!([]);
        }
        if method == "any" {
            operation["summary"] = json!("Catch-all fallback");
        }
        paths
            .entry(openapi_path(&op.path))
            .or_default()
            .insert(method, operation);
    }
    let path_items: Map<String, Value> = paths
        .into_iter()
        .map(|(path, methods)| {
            let mut item = Map::new();
            for (method, operation) in methods {
                item.insert(method, operation);
            }
            (path, Value::Object(item))
        })
        .collect();
    let tags: Vec<Value> = tag_names
        .iter()
        .map(|name| json!({ "name": name }))
        .collect();
    json!({
        "openapi": "3.1.0",
        "info": {
            "title": "Runway API",
            "version": env!("CARGO_PKG_VERSION"),
            "description": "Self-hosted deployment platform. Auth: Bearer ak_ API keys or a browser session cookie for /api/v1, rw_/dp_ deploy tokens for /api/deploy, GitHub App signatures for inbound webhooks."
        },
        "servers": [{ "url": "/" }],
        "tags": tags,
        "components": {
            "securitySchemes": {
                "bearerApiKey": {
                    "type": "http",
                    "scheme": "bearer",
                    "bearerFormat": "ak_ API key; optionally scoped to read, deploy, env, manage and one project"
                },
                "sessionCookie": {
                    "type": "apiKey",
                    "in": "cookie",
                    "name": "runway_session"
                }
            }
        },
        "security": [{ "bearerApiKey": [] }, { "sessionCookie": [] }],
        "paths": Value::Object(path_items),
    })
}

fn operation_id(op: &Operation) -> String {
    let mut id = op.method.to_ascii_lowercase();
    for segment in op.path.split('/').filter(|s| !s.is_empty()) {
        id.push('_');
        let cleaned: String = segment
            .trim_matches(|c| c == '{' || c == '}')
            .trim_start_matches('*')
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() {
                    c.to_ascii_lowercase()
                } else {
                    '_'
                }
            })
            .collect();
        id.push_str(cleaned.trim_matches('_'));
    }
    id
}

fn md_escape(value: &str) -> String {
    value.replace('|', "\\|").replace('\n', " ")
}

/// Generated `docs/api-coverage.md` content.
pub fn coverage_markdown() -> String {
    let ops = operations();
    let total = ops.len();
    let cli = ops.iter().filter(|o| !o.cli.is_empty()).count();
    let mcp = ops.iter().filter(|o| !o.mcp.is_empty()).count();
    let excluded = ops.iter().filter(|o| !o.excluded.is_empty()).count();
    let decided = ops
        .iter()
        .filter(|o| !o.excluded.is_empty() || !o.cli.is_empty() || !o.mcp.is_empty())
        .count();
    let non_excluded = total - excluded;
    let pct = if total == 0 {
        0.0
    } else {
        decided as f64 / total as f64 * 100.0
    };
    let cli_pct = if non_excluded == 0 {
        0.0
    } else {
        let covered = ops
            .iter()
            .filter(|o| o.excluded.is_empty() && !o.cli.is_empty())
            .count();
        covered as f64 / non_excluded as f64 * 100.0
    };
    let mcp_pct = if non_excluded == 0 {
        0.0
    } else {
        let covered = ops
            .iter()
            .filter(|o| o.excluded.is_empty() && !o.mcp.is_empty())
            .count();
        covered as f64 / non_excluded as f64 * 100.0
    };
    let mut out = String::new();
    out.push_str("# Runway API coverage\n\n");
    out.push_str("Generated from `crates/api/src/api_surface.json` by `crates/api/src/api_surface.rs`. Do not edit by hand. Regenerate with:\n\n");
    out.push_str("```bash\nUPDATE_API_DOCS=1 cargo test -p runway-api api_surface\n```\n\n");
    out.push_str(&format!(
        "- HTTP operations discovered in `crates/api/src/lib.rs`: {total}\n- Operations with a CLI command: {cli} ({cli_pct:.1}% of {non_excluded} non-excluded)\n- Operations with an MCP tool: {mcp} ({mcp_pct:.1}% of {non_excluded} non-excluded)\n- Deliberate design exclusions: {excluded}\n- Decision coverage: {decided}/{total} ({pct:.1}%)\n\n"
    ));
    out.push_str("The CI test `api_surface_matches_router` fails if a new route in `crates/api/src/lib.rs` is missing from this table. `api_surface_docs_are_fresh` fails if `docs/openapi.json` or this file drifts.\n\n");
    out.push_str("MCP intentionally leaves credential, instance-admin and inbound webhook operations on the CLI or REST surfaces; every agent workflow has a task-shaped tool.\n\n");
    out.push_str(
        "| Method | Path | CLI command | MCP tool | Decision |\n| --- | --- | --- | --- | --- |\n",
    );
    for op in ops {
        let cli = if op.cli.is_empty() {
            "-".to_string()
        } else {
            format!("`{}`", md_escape(&op.cli))
        };
        let mcp = if op.mcp.is_empty() {
            "-".to_string()
        } else {
            format!("`{}`", md_escape(&op.mcp))
        };
        out.push_str(&format!(
            "| {} | `{}` | {} | {} | {} |\n",
            op.method,
            md_escape(&op.path),
            cli,
            mcp,
            md_escape(&op.decision())
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn router_operations(src: &str) -> BTreeSet<(String, String)> {
        let fn_start = src
            .find("pub fn router(")
            .expect("router function present in lib.rs");
        let open = fn_start + src[fn_start..].find('{').expect("router body");
        let mut depth = 0usize;
        let mut in_str = false;
        let mut in_line_comment = false;
        let mut in_block_comment = false;
        let mut escape = false;
        let bytes = src.as_bytes();
        let mut close = src.len();
        let mut k = open;
        while k < bytes.len() {
            let c = bytes[k] as char;
            if in_line_comment {
                if c == '\n' {
                    in_line_comment = false;
                }
            } else if in_block_comment {
                if c == '*' && bytes.get(k + 1) == Some(&b'/') {
                    in_block_comment = false;
                    k += 1;
                }
            } else if in_str {
                if escape {
                    escape = false;
                } else if c == '\\' {
                    escape = true;
                } else if c == '"' {
                    in_str = false;
                }
            } else if c == '/' && bytes.get(k + 1) == Some(&b'/') {
                in_line_comment = true;
                k += 1;
            } else if c == '/' && bytes.get(k + 1) == Some(&b'*') {
                in_block_comment = true;
                k += 1;
            } else if c == '"' {
                in_str = true;
            } else if c == '{' {
                depth += 1;
            } else if c == '}' {
                depth -= 1;
                if depth == 0 {
                    close = k;
                    break;
                }
            }
            k += 1;
        }
        let body = &src[open..close];
        let bytes = body.as_bytes();
        let mut ops: BTreeSet<(String, String)> = BTreeSet::new();
        let needle = b".route(";
        let mut i = 0usize;
        while i + needle.len() <= bytes.len() {
            if &bytes[i..i + needle.len()] != needle {
                i += 1;
                continue;
            }
            let mut j = i + needle.len();
            let mut paren_depth = 1usize;
            let mut in_str = false;
            let mut esc = false;
            while j < bytes.len() && paren_depth > 0 {
                let c = bytes[j] as char;
                if in_str {
                    if esc {
                        esc = false;
                    } else if c == '\\' {
                        esc = true;
                    } else if c == '"' {
                        in_str = false;
                    }
                } else if c == '"' {
                    in_str = true;
                } else if c == '(' {
                    paren_depth += 1;
                } else if c == ')' {
                    paren_depth -= 1;
                }
                j += 1;
            }
            let args = &body[i + needle.len()..j - 1];
            let Some((path, rest)) = parse_route_args(args) else {
                i = j;
                continue;
            };
            for method in route_methods(rest) {
                let m = if method == "any" {
                    "ANY".to_string()
                } else {
                    method.to_ascii_uppercase()
                };
                ops.insert((m, path.clone()));
            }
            i = j;
        }
        ops
    }

    fn parse_route_args(args: &str) -> Option<(String, &str)> {
        let args = args.trim_start();
        let rest = args.strip_prefix('"')?;
        let end = rest.find('"')?;
        let path = rest[..end].to_string();
        Some((path, &rest[end + 1..]))
    }

    fn route_methods(rest: &str) -> Vec<String> {
        let methods = [
            "get", "post", "put", "delete", "patch", "head", "options", "any",
        ];
        let bytes = rest.as_bytes();
        let mut found = Vec::new();
        let mut i = 0usize;
        let mut in_str = false;
        while i < bytes.len() {
            let c = bytes[i] as char;
            if in_str {
                if c == '\\' {
                    i += 2;
                    continue;
                }
                if c == '"' {
                    in_str = false;
                }
                i += 1;
                continue;
            }
            if c == '"' {
                in_str = true;
                i += 1;
                continue;
            }
            if c.is_ascii_alphabetic() || c == '_' {
                let start = i;
                while i < bytes.len()
                    && ((bytes[i] as char).is_ascii_alphanumeric() || bytes[i] == b'_')
                {
                    i += 1;
                }
                let word = &rest[start..i];
                let mut k = i;
                while k < bytes.len() && (bytes[k] as char).is_whitespace() {
                    k += 1;
                }
                if methods.contains(&word)
                    && bytes.get(k) == Some(&b'(')
                    && !found.contains(&word.to_string())
                {
                    found.push(word.to_string());
                }
                continue;
            }
            i += 1;
        }
        found
    }

    #[test]
    fn api_surface_matches_router() {
        let ops = operations();
        let mut seen: BTreeSet<(String, String)> = BTreeSet::new();
        for op in ops {
            assert!(
                seen.insert((op.method.clone(), op.path.clone())),
                "duplicate operation {} {}",
                op.method,
                op.path
            );
            if op.excluded.is_empty() {
                assert!(
                    !op.cli.is_empty() || !op.mcp.is_empty(),
                    "{} {} has no CLI command, MCP tool or exclusion",
                    op.method,
                    op.path
                );
                assert!(
                    !op.cli.is_empty() || !op.mcp.is_empty(),
                    "{} {} decision is empty",
                    op.method,
                    op.path
                );
            } else {
                assert!(
                    op.cli.is_empty() && op.mcp.is_empty(),
                    "{} {} is excluded but also names a surface",
                    op.method,
                    op.path
                );
            }
            assert!(!op.summary.trim().is_empty(), "{} {}", op.method, op.path);
        }
        let router = router_operations(include_str!("lib.rs"));
        let missing: Vec<_> = router.difference(&seen).cloned().collect();
        let stale: Vec<_> = seen.difference(&router).cloned().collect();
        assert!(
            missing.is_empty(),
            "routes in lib.rs missing from api_surface.json: {missing:?}"
        );
        assert!(
            stale.is_empty(),
            "api_surface.json operations no longer in lib.rs: {stale:?}"
        );
    }

    #[test]
    fn api_surface_docs_are_fresh() {
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .expect("repo root");
        let openapi_path = root.join("docs/openapi.json");
        let coverage_path = root.join("docs/api-coverage.md");
        let openapi = format!(
            "{}\n",
            serde_json::to_string_pretty(&openapi_document()).expect("openapi json")
        );
        let coverage = coverage_markdown();
        if std::env::var("UPDATE_API_DOCS").ok().as_deref() == Some("1") {
            std::fs::write(&openapi_path, &openapi).expect("write docs/openapi.json");
            std::fs::write(&coverage_path, &coverage).expect("write docs/api-coverage.md");
            return;
        }
        let current_openapi =
            std::fs::read_to_string(&openapi_path).expect("docs/openapi.json is checked in");
        assert_eq!(
            current_openapi, openapi,
            "docs/openapi.json is stale; run UPDATE_API_DOCS=1 cargo test -p runway-api api_surface_docs_are_fresh"
        );
        let current_coverage =
            std::fs::read_to_string(&coverage_path).expect("docs/api-coverage.md is checked in");
        assert_eq!(
            current_coverage, coverage,
            "docs/api-coverage.md is stale; run UPDATE_API_DOCS=1 cargo test -p runway-api api_surface_docs_are_fresh"
        );
    }

    #[test]
    fn openapi_document_is_valid_and_covers_the_changed_route() {
        let doc = openapi_document();
        assert_eq!(doc["openapi"], "3.1.0");
        assert_eq!(
            doc["info"]["version"],
            env!("CARGO_PKG_VERSION"),
            "OpenAPI version must match the crate version"
        );
        let paths = doc["paths"].as_object().unwrap();
        assert!(paths.get("/api/v1/projects").unwrap().get("get").is_some());
        assert!(paths.get("/api/v1/projects").unwrap().get("post").is_some());
        assert!(paths.get("/api/v1/openapi.json").is_some());
        assert!(paths
            .get("/api/v1/deployments")
            .unwrap()
            .get("get")
            .is_some());
        assert!(doc["components"]["securitySchemes"]["bearerApiKey"].is_object());
    }

    #[test]
    fn coverage_markdown_matches_static_table() {
        let md = coverage_markdown();
        let total = operations().len();
        assert!(md.contains(&format!(
            "HTTP operations discovered in `crates/api/src/lib.rs`: {total}"
        )));
        assert!(md.contains("Decision coverage:"));
        assert!(md.contains("| GET | `/api/v1/projects` |"));
    }
}
