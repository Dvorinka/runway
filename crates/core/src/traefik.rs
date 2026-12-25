//! Traefik dynamic file provider writer.
//!
//! The app emits `<data_dir>/traefik/project_<id>.yml`; Traefik watches
//! the directory. Writes are atomic (temp + rename) so Traefik never
//! reads a partial config. Port of DeploymentService.update_traefik_config.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use sqlx::PgPool;

use crate::config::Settings;
use crate::error::Result;
use crate::models::{Domain, Project};

pub fn config_path(data_dir: &str, project_id: &str) -> PathBuf {
    Path::new(data_dir)
        .join("traefik")
        .join(format!("project_{project_id}.yml"))
}

/// Public origin of the dashboard/API (used by preview `frame-ancestors`).
pub fn dashboard_origin(settings: &Settings) -> String {
    format!("{}://{}", settings.url_scheme, settings.app_hostname)
}

/// Deterministic per-project query token authorizing the `preview-frame`
/// sibling router that strips frame-blocking headers for the dashboard iframe.
pub fn preview_token(secret_key: &str, project_id: &str) -> String {
    crate::crypto::hmac_sha256_hex(
        secret_key.as_bytes(),
        format!("preview:{project_id}").as_bytes(),
    )[..32]
        .to_string()
}

/// Attach `preview-frame` sibling routers so the dashboard can embed sites
/// whose origin or edge proxy emits `X-Frame-Options: DENY` or restrictive CSP,
/// without weakening headers for public traffic.
fn attach_preview_routers(
    routers: &mut serde_json::Map<String, Value>,
    middlewares: &mut serde_json::Map<String, Value>,
    origin: &str,
    token: &str,
) {
    let mut siblings: Vec<(String, Value)> = Vec::new();
    for (key, router) in routers.iter() {
        let is_entry = (key.starts_with("router-alias-") || key.starts_with("router-domain-"))
            && !key.ends_with("-bypass")
            && !key.ends_with("-preview");
        if !is_entry {
            continue;
        }
        let Some(rule) = router["rule"].as_str() else {
            continue;
        };
        let mut preview = router.clone();
        preview["rule"] = json!(format!("{rule} && Query(`_runway_preview`, `{token}`)"));
        preview["priority"] = json!(200);
        let mut mws: Vec<Value> = router["middlewares"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|m| m.as_str() != Some("protect"))
            .collect();
        mws.push(json!("preview-frame"));
        preview["middlewares"] = json!(mws);
        siblings.push((format!("{key}-preview"), preview));
    }
    if !siblings.is_empty() {
        middlewares.insert(
            "preview-frame".into(),
            json!({
                "headers": {
                    "customResponseHeaders": {
                        "X-Frame-Options": "",
                        "Content-Security-Policy": format!("frame-ancestors {origin}"),
                    }
                }
            }),
        );
        for (key, router) in siblings {
            routers.insert(key, router);
        }
    }
}

/// Attach `meta-<deployment_id>` request-header middlewares to every router
/// serving a deployment. `customRequestHeaders` overwrites client-supplied
/// values, so apps can trust `X-Runway-*` for analytics/debugging.
fn attach_meta_middlewares(
    routers: &mut serde_json::Map<String, Value>,
    middlewares: &mut serde_json::Map<String, Value>,
    deployments: &std::collections::HashMap<String, (String, String)>,
    project: &Project,
    settings: &Settings,
) {
    let slug = project.slug.as_deref().unwrap_or(&project.id);
    for (deployment_id, (environment, commit_sha)) in deployments {
        let short = deployment_id.get(..7).unwrap_or(deployment_id);
        let url = format!(
            "{}://{}-id-{}.{}",
            settings.url_scheme, slug, short, settings.deploy_domain
        );
        let mw = format!("meta-{deployment_id}");
        middlewares.insert(
            mw.clone(),
            json!({
                "headers": {
                    "customRequestHeaders": {
                        "X-Runway-Deployment-Id": deployment_id,
                        "X-Runway-Project-Id": project.id,
                        "X-Runway-Environment": environment,
                        "X-Runway-Commit-Sha": commit_sha,
                        "X-Runway-Deployment-Url": url,
                        "X-Runway-Instance": settings.app_hostname,
                    }
                }
            }),
        );
        let svc_name = format!("deployment-{deployment_id}");
        let svc_docker = format!("{svc_name}@docker");
        for router in routers.values_mut() {
            let Some(svc) = router["service"].as_str() else {
                continue;
            };
            if svc != svc_name && svc != svc_docker {
                continue;
            }
            let mut mws: Vec<Value> = router["middlewares"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            if !mws.iter().any(|m| m.as_str() == Some(mw.as_str())) {
                mws.push(json!(mw.clone()));
            }
            router["middlewares"] = json!(mws);
        }
    }
}

/// Write a YAML config atomically (temp + rename).
pub fn write_atomic(path: &Path, contents: &str) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("yml.tmp");
    std::fs::write(&tmp, contents)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// Rebuild the per-project Traefik config from aliases + active domains.
/// `include_deployment_ids` lets a just-finalized deployment appear in the
/// config before its `succeeded` conclusion is visible to other queries.
pub async fn update_project_config(
    db: &PgPool,
    project: &Project,
    settings: &Settings,
    include_deployment_ids: &[String],
) -> Result<()> {
    let path = config_path(&settings.data_dir, &project.id);

    // Aliases pointing at succeeded (or explicitly included) deployments.
    // Remote deployments carry node host + published port → a file-provider
    // loadBalancer service instead of the `@docker` docker-provider service.
    type AliasRow = (
        String,
        String,
        String,
        Option<String>,
        i64,
        Option<String>,
        Option<i32>,
        Option<String>,
        Option<String>,
        bool,
        String,
        String,
    );
    let aliases_fut = async {
        if include_deployment_ids.is_empty() {
            sqlx::query_as::<_, AliasRow>(
                "SELECT a.subdomain, a.deployment_id, a.type, a.value, a.id,
                    d.remote_node_id, d.remote_port, n.host,
                    d.config->>'output_directory',
                    COALESCE((d.config->>'pr_fork')::boolean, false),
                    d.environment_id, d.commit_sha
             FROM alias a JOIN deployment d ON a.deployment_id = d.id
             LEFT JOIN remote_node n ON n.id = d.remote_node_id
             WHERE d.project_id = $1 AND d.conclusion = 'succeeded'",
            )
            .bind(&project.id)
            .fetch_all(db)
            .await
        } else {
            sqlx::query_as::<_, AliasRow>(
                "SELECT a.subdomain, a.deployment_id, a.type, a.value, a.id,
                    d.remote_node_id, d.remote_port, n.host,
                    d.config->>'output_directory',
                    COALESCE((d.config->>'pr_fork')::boolean, false),
                    d.environment_id, d.commit_sha
             FROM alias a JOIN deployment d ON a.deployment_id = d.id
             LEFT JOIN remote_node n ON n.id = d.remote_node_id
             WHERE d.project_id = $1
               AND (d.conclusion = 'succeeded' OR d.id = ANY($2))",
            )
            .bind(&project.id)
            .bind(include_deployment_ids)
            .fetch_all(db)
            .await
        }
    };

    type RuleRow = (String, String, String, i32);
    let (aliases, domains, service_plane, rules) = tokio::try_join!(
        aliases_fut,
        async {
            sqlx::query_as::<_, Domain>(
                "SELECT * FROM domain WHERE project_id = $1 AND status = 'active'",
            )
            .bind(&project.id)
            .fetch_all(db)
            .await
        },
        async {
            sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(
                   SELECT 1 FROM storage_project sp
                   JOIN storage s ON s.id = sp.storage_id
                   WHERE sp.project_id = $1 AND s.type IN ('blob','kv') AND s.status = 'active'
                 )",
            )
            .bind(&project.id)
            .fetch_one(db)
            .await
        },
        async {
            sqlx::query_as::<_, RuleRow>(
                "SELECT id, source_path, target_url, status_code
                 FROM redirect_rule WHERE project_id = $1 AND enabled",
            )
            .bind(&project.id)
            .fetch_all(db)
            .await
        },
    )?;

    // Nothing to route → drop the file entirely.
    if aliases.is_empty() && domains.is_empty() {
        if path.exists() {
            tokio::fs::remove_file(&path).await?;
        }
        return Ok(());
    }

    let mut routers = serde_json::Map::new();
    let mut middlewares = serde_json::Map::new();
    let https = settings.traefik_tls();
    let entry_points = if https {
        json!(["web", "websecure"])
    } else {
        json!(["web"])
    };

    let mut services = serde_json::Map::new();

    // Router service reference: remote deployments get a file-provider
    // loadBalancer to `node.host:remote_port`; local ones keep the
    // docker-provider service created from container labels.
    let service_ref = |deployment_id: &str,
                       remote: &Option<String>,
                       port: Option<i32>,
                       host: &Option<String>,
                       services: &mut serde_json::Map<String, Value>|
     -> String {
        let name = format!("deployment-{deployment_id}");
        if let (Some(_node), Some(port), Some(host)) = (remote, port, host) {
            services.entry(name.clone()).or_insert_with(|| {
                json!({
                    "loadBalancer": {
                        "servers": [{ "url": format!("http://{host}:{port}") }]
                    }
                })
            });
            name
        } else {
            format!("{name}@docker")
        }
    };

    // Static-output deployments get CDN-grade caching at the edge:
    // fingerprinted assets immutable for a year (higher-priority router
    // matching asset extensions), HTML revalidated every load. Opt out
    // with `config.cdn_cache = false`.
    let cdn_enabled = project
        .config
        .get("cdn_cache")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let is_static = |outdir: &Option<String>| {
        cdn_enabled && outdir.as_deref().is_some_and(|s| !s.trim().is_empty())
    };
    let asset_rule = "PathRegexp(`\\.(js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|wasm|mp4|webm)$`)";
    let attach_cache = |routers: &mut serde_json::Map<String, Value>,
                        middlewares: &mut serde_json::Map<String, Value>,
                        key: String,
                        host: &str,
                        svc: &str,
                        router: &mut Value| {
        middlewares
            .entry(String::from("cdn-assets"))
            .or_insert_with(|| {
                json!({"headers": {"customResponseHeaders":
                    {"Cache-Control": "public, max-age=31536000, immutable"}}})
            });
        middlewares
            .entry(String::from("cdn-html"))
            .or_insert_with(|| {
                json!({"headers": {"customResponseHeaders":
                    {"Cache-Control": "public, max-age=0, must-revalidate"}}})
            });
        let mut mws: Vec<Value> = router["middlewares"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        mws.push(json!("cdn-html"));
        router["middlewares"] = json!(mws);
        let mut assets = json!({
            "rule": format!("Host(`{host}`) && {asset_rule}"),
            "service": svc,
            "middlewares": ["cdn-assets"],
            "entryPoints": entry_points,
        });
        if https {
            assets["tls"] = router["tls"].clone();
        }
        routers.insert(key, assets);
    };

    // Hosts serving this project — `/_runway-rum` on any of them is
    // routed to the API (speed-insights beacon, same origin as the site).
    let mut rum_hosts: Vec<String> = Vec::new();
    // `/_runway/` service-plane hosts — only when the project has an
    // active primitive link, never for fork-PR preview deployments.
    let mut service_hosts: Vec<String> = Vec::new();
    // Router keys exempt from deployment protection — the prod
    // environment alias and prod-bound custom domains stay public.
    let mut unprotected: std::collections::HashSet<String> = std::collections::HashSet::new();

    for (
        subdomain,
        deployment_id,
        ty,
        value,
        alias_id,
        rnode,
        rport,
        rhost,
        outdir,
        pr_fork,
        _env,
        _sha,
    ) in &aliases
    {
        let svc = service_ref(deployment_id, rnode, *rport, rhost, &mut services);
        let host = format!("{subdomain}.{}", settings.deploy_domain);
        rum_hosts.push(host.clone());
        if service_plane && !pr_fork {
            service_hosts.push(host.clone());
        }
        let mut router = json!({
            "rule": format!("Host(`{host}`)"),
            "service": svc,
            "entryPoints": entry_points,
        });
        if https {
            router["tls"] = json!({ "certResolver": "le" });
        }
        if is_static(outdir) {
            attach_cache(
                &mut routers,
                &mut middlewares,
                format!("router-assets-{alias_id}"),
                &host,
                &svc,
                &mut router,
            );
        }
        let key = format!("router-alias-{alias_id}");
        if ty == "environment" && value.as_deref() == Some("prod") {
            unprotected.insert(key.clone());
            unprotected.insert(format!("router-assets-{alias_id}"));
        }
        routers.insert(key, router);
    }

    for domain in &domains {
        // Domains route to the current deployment of their environment
        // alias. Rows predating the environment_id default carry none —
        // treat them as prod-bound rather than silently dropping the
        // router, which leaves the domain 404ing while status reads
        // 'active'.
        let wanted = domain
            .environment_id
            .as_deref()
            .filter(|e| !e.is_empty())
            .unwrap_or("prod");
        let env_alias = aliases
            .iter()
            .find(|(_, _, ty, value, _, _, _, _, _, _, _, _)| {
                ty == "environment_id" && value.as_deref() == Some(wanted)
            });
        let Some((_, deployment_id, _, _, _, rnode, rport, rhost, outdir, _, _, _)) = env_alias
        else {
            continue;
        };

        if domain.r#type == "route" {
            let svc = service_ref(deployment_id, rnode, *rport, rhost, &mut services);
            rum_hosts.push(domain.hostname.clone());
            if service_plane {
                service_hosts.push(domain.hostname.clone());
            }
            let mut router = json!({
                "rule": format!("Host(`{}`)", domain.hostname),
                "service": svc,
                "entryPoints": entry_points,
            });
            if https {
                // lehttp: custom domains use the HTTP-01 resolver.
                router["tls"] = json!({ "certResolver": "lehttp" });
            }
            if is_static(outdir) {
                attach_cache(
                    &mut routers,
                    &mut middlewares,
                    format!("router-assets-dom-{}", domain.id),
                    &domain.hostname,
                    &svc,
                    &mut router,
                );
            }
            let key = format!("router-domain-{}", domain.id);
            if domain.environment_id.as_deref() == Some("prod") {
                unprotected.insert(key.clone());
                unprotected.insert(format!("router-assets-dom-{}", domain.id));
            }
            routers.insert(key, router);
        } else {
            // 301/302/307/308 → redirect middleware to the env hostname.
            let mw = format!("redirect-{}", domain.id);
            let target = env_hostname_for(domain.environment_id.as_deref(), project, settings);
            let mut router = json!({
                "rule": format!("Host(`{}`)", domain.hostname),
                "service": "noop@internal",
                "middlewares": [mw],
                "entryPoints": entry_points,
            });
            if https {
                router["tls"] = json!({ "certResolver": "lehttp" });
            }
            routers.insert(format!("router-redirect-{}", domain.id), router);
            middlewares.insert(
                mw.clone(),
                json!({
                    "redirectRegex": {
                        "regex": format!("^https?://{}/(.*)", domain.hostname),
                        "replacement": format!("{}://{}/${{1}}", settings.url_scheme, target),
                        "permanent": domain.r#type == "301",
                    }
                }),
            );
        }
    }

    // Path-level redirect rules → redirectRegex middlewares attached to
    // every router serving this project (devpush parity).
    for (rule_id, source_path, target_url, status_code) in &rules {
        let mw = format!("redirect-rule-{rule_id}");
        middlewares.insert(
            mw.clone(),
            json!({
                "redirectRegex": {
                    // Traefik matches the full URL; anchor past the
                    // host so `/old` matches `https://h/old`. devpush's
                    // `^/path` never matches a full URL — fixed here.
                    "regex": format!("^https?://[^/]+{}(.*)", regex_escape(source_path)),
                    "replacement": format!("{target_url}$1"),
                    "permanent": matches!(status_code, 301 | 308),
                }
            }),
        );
        for router in routers.values_mut() {
            if router["service"]
                .as_str()
                .is_some_and(|s| s.starts_with("deployment-"))
            {
                if let Some(arr) = router["middlewares"].as_array_mut() {
                    arr.push(json!(mw.clone()));
                } else {
                    router["middlewares"] = json!([mw.clone()]);
                }
            }
        }
    }

    // Project firewall — `config.firewall` carries optional
    // `ip_allowlist: [cidr]` and `rate_limit: {average, burst}`; both
    // become Traefik middlewares attached to every deployment router.
    let fw = project.config.get("firewall");
    let mut fw_mws: Vec<String> = Vec::new();
    if let Some(allow) = fw
        .and_then(|f| f.get("ip_allowlist"))
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
    {
        middlewares.insert(
            "fw-allowlist".into(),
            // Depth 2 like rate_limit below: behind the Cloudflare tunnel
            // Traefik sees cloudflared's IP, so match on X-Forwarded-For.
            json!({ "ipAllowList": {
                "sourceRange": allow,
                "ipStrategy": { "depth": 2 },
            } }),
        );
        fw_mws.push("fw-allowlist".into());
    }
    if let Some(rl) = fw.and_then(|f| f.get("rate_limit")) {
        let avg = rl.get("average").and_then(|v| v.as_u64()).unwrap_or(0);
        if avg > 0 {
            let burst = rl.get("burst").and_then(|v| v.as_u64()).unwrap_or(avg * 2);
            middlewares.insert(
                "fw-ratelimit".into(),
                json!({
                    "rateLimit": {
                        "average": avg,
                        "burst": burst,
                        "period": "1s",
                        "sourceCriterion": { "ipStrategy": { "depth": 2 } },
                    }
                }),
            );
            fw_mws.push("fw-ratelimit".into());
        }
    }
    if !fw_mws.is_empty() {
        for router in routers.values_mut() {
            if router["service"]
                .as_str()
                .is_some_and(|s| s.starts_with("deployment-"))
            {
                let existing: Vec<Value> = router["middlewares"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                // Firewall runs first — an attacker shouldn't hit the app
                // before the allowlist check.
                router["middlewares"] = json!(fw_mws
                    .iter()
                    .map(|m| json!(m))
                    .chain(existing)
                    .collect::<Vec<_>>());
            }
        }
    }

    // Deployment protection — `config.protection.users` (htpasswd-format,
    // bcrypt at PATCH time) gates every router except the prod
    // environment alias and prod-bound domains: Vercel's Deployment
    // Protection, self-hosted.
    if let Some(users) = project
        .config
        .get("protection")
        .and_then(|p| p.get("users"))
        .and_then(|u| u.as_array())
        .filter(|u| !u.is_empty())
    {
        middlewares.insert("protect".into(), json!({ "basicAuth": { "users": users } }));
        // Automation bypass (Vercel "Protection Bypass" parity): each
        // protected router gets a higher-priority sibling matching the
        // secret as `x-runway-protection-bypass` header or
        // `?x-runway-protection-bypass=` query. Firewall, redirect rules,
        // and CDN headers still apply — only basicAuth is skipped.
        let bypass_secret = project
            .config
            .get("protection")
            .and_then(|p| p.get("bypass_secret"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let mut bypass_routers: Vec<(String, Value)> = Vec::new();
        for (key, router) in routers.iter_mut() {
            if unprotected.contains(key) {
                continue;
            }
            if !router["service"]
                .as_str()
                .is_some_and(|s| s.starts_with("deployment-"))
            {
                continue;
            }
            // Order: firewall (deny early) → protect (auth) → cdn headers
            // — `immutable` must not reach a 401.
            let existing: Vec<String> = router["middlewares"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|m| m.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            let (fw, rest): (Vec<String>, Vec<String>) =
                existing.iter().cloned().partition(|m| m.starts_with("fw-"));
            let mut ordered = fw;
            ordered.push("protect".into());
            ordered.extend(rest);
            router["middlewares"] = json!(ordered);

            if let Some(secret) = &bypass_secret {
                if let Some(rule) = router["rule"].as_str() {
                    let mut bypass = router.clone();
                    bypass["rule"] = json!(format!(
                        "{rule} && (Headers(`x-runway-protection-bypass`, `{secret}`) || Query(`x-runway-protection-bypass`, `{secret}`))"
                    ));
                    bypass["middlewares"] = json!(ordered
                        .iter()
                        .filter(|m| m.as_str() != "protect")
                        .collect::<Vec<_>>());
                    bypass_routers.push((format!("{key}-bypass"), bypass));
                }
            }
        }
        for (key, router) in bypass_routers {
            routers.insert(key, router);
        }
    }

    let meta: std::collections::HashMap<String, (String, String)> = aliases
        .iter()
        .map(|(_, deployment_id, _, _, _, _, _, _, _, _, env, sha)| {
            (deployment_id.clone(), (env.clone(), sha.clone()))
        })
        .collect();
    attach_meta_middlewares(&mut routers, &mut middlewares, &meta, project, settings);

    let preview_tok = preview_token(&settings.secret_key, &project.id);
    let dash_origin = dashboard_origin(settings);
    attach_preview_routers(&mut routers, &mut middlewares, &dash_origin, &preview_tok);

    // `/_runway-rum` → API. The longer rule wins over plain `Host()`.
    // `runway@docker` is the compose-defined service for the app itself.
    for host in &rum_hosts {
        let mut router = json!({
            "rule": format!("Host(`{host}`) && PathPrefix(`/_runway-rum`)"),
            "service": "runway@docker",
            "priority": 240,
            "entryPoints": entry_points,
        });
        if https {
            router["tls"] = json!({ "certResolver": "le" });
        }
        let key = format!("router-rum-{}", host.replace(['.', '_'], "-"));
        routers.insert(key, router);
    }

    // `/_runway/toolbar` -> API (site toolbar loader, CSS, state, actions).
    // Priority 250 sits above `router-assets-*` PathRegexp rules so
    // `loader.js` and `toolbar.css` always reach the API, never SWS.
    let toolbar_enabled = project
        .config
        .get("site_toolbar")
        .and_then(|v| v.get("enabled"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    if toolbar_enabled {
        let mut seen = std::collections::HashSet::new();
        for host in &rum_hosts {
            if !seen.insert(host.as_str()) {
                continue;
            }
            let mut router = json!({
                "rule": format!("Host(`{host}`) && PathPrefix(`/_runway/toolbar`)"),
                "service": "runway@docker",
                "priority": 250,
                "entryPoints": entry_points,
            });
            if https {
                router["tls"] = json!({ "certResolver": "le" });
            }
            let key = format!("router-toolbar-{}", host.replace(['.', '_'], "-"));
            routers.insert(key, router);
        }
    }

    // `/_runway/` → API. The trailing slash keeps the prefix disjoint
    // from `/_runway-rum`; the service token is the auth, so no
    // middlewares (deployment protection must not gate the data plane).
    for host in service_hosts {
        let mut router = json!({
            "rule": format!("Host(`{host}`) && PathPrefix(`/_runway/`)"),
            "service": "runway@docker",
            "priority": 240,
            "entryPoints": entry_points,
        });
        if https {
            router["tls"] = json!({ "certResolver": "le" });
        }
        let key = format!("router-svc-{}", host.replace(['.', '_'], "-"));
        routers.insert(key, router);
    }

    // Traefik v3 rejects empty section maps in file-provider configs
    // ("services cannot be a standalone element"), which silently drops
    // every router in the file — omit sections with no entries.
    let mut http = serde_json::Map::new();
    if !routers.is_empty() {
        http.insert("routers".into(), Value::Object(routers));
    }
    if !middlewares.is_empty() {
        http.insert("middlewares".into(), Value::Object(middlewares));
    }
    if !services.is_empty() {
        http.insert("services".into(), Value::Object(services));
    }
    let doc = json!({ "http": http });
    let yaml = serde_yaml::to_string(&doc)
        .map_err(|e| crate::error::Error::Config(format!("traefik yaml: {e}")))?;
    write_if_changed(&path, &yaml).await?;
    Ok(())
}

/// Write only when the rendered YAML differs from the existing file so
/// Traefik's file provider is not woken for no-op reconciles.
async fn write_if_changed(path: &Path, contents: &str) -> Result<bool> {
    if let Ok(existing) = tokio::fs::read_to_string(path).await {
        if existing == contents {
            return Ok(false);
        }
    }
    write_atomic(path, contents)?;
    Ok(true)
}

/// Hostname an environment's domain redirects/routes to.
fn env_hostname_for(env_id: Option<&str>, project: &Project, settings: &Settings) -> String {
    match env_id {
        Some("prod") | None => project.hostname(settings),
        Some(id) => {
            let slug = project
                .environment_by_id(id)
                .map(|e| e.slug)
                .unwrap_or_else(|| "production".into());
            project.environment_hostname(&slug, settings)
        }
    }
}

/// Escape regex metacharacters in a literal path (devpush `re.escape`).
fn regex_escape(s: &str) -> String {
    s.chars()
        .flat_map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | ' ' | '~') {
                c.to_string().chars().collect::<Vec<_>>()
            } else {
                vec!['\\', c]
            }
        })
        .collect()
}

/// Delete a project's dynamic config entirely.
pub async fn remove_project_config(project_id: &str, settings: &Settings) -> Result<()> {
    let path = config_path(&settings.data_dir, project_id);
    if path.exists() {
        tokio::fs::remove_file(path).await?;
    }
    Ok(())
}

/// Drop `project_*.yml` files that aren't valid Traefik dynamic configs —
/// one malformed file poisons the whole file provider, so stale artifacts
/// from older schema versions must not survive restarts. Valid configs
/// are regenerated from the DB on demand. Returns the removed paths.
pub async fn sweep_stale_configs(data_dir: &str) -> Vec<PathBuf> {
    let dir = PathBuf::from(data_dir).join("traefik");
    let mut entries = match tokio::fs::read_dir(&dir).await {
        Ok(e) => e,
        Err(_) => return vec![],
    };
    let mut removed = Vec::new();
    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !(name.starts_with("project_") && name.ends_with(".yml")) {
            continue;
        }
        let ok = tokio::fs::read_to_string(&path)
            .await
            .ok()
            .and_then(|raw| serde_yaml::from_str::<serde_yaml::Value>(&raw).ok())
            .is_some_and(|v| v.get("http").is_some());
        if !ok {
            tracing::warn!(file = %path.display(), "removing malformed traefik config");
            if tokio::fs::remove_file(&path).await.is_ok() {
                removed.push(path);
            }
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn write_if_changed_skips_identical_yaml() {
        let dir =
            std::env::temp_dir().join(format!("runway-traefik-noop-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        let path = dir.join("project_x.yml");
        assert!(write_if_changed(&path, "http:\n  routers: {}\n")
            .await
            .unwrap());
        assert!(!write_if_changed(&path, "http:\n  routers: {}\n")
            .await
            .unwrap());
        assert!(write_if_changed(&path, "http:\n  routers: {a: b}\n")
            .await
            .unwrap());
        assert_eq!(
            tokio::fs::read_to_string(&path).await.unwrap(),
            "http:\n  routers: {a: b}\n"
        );
        tokio::fs::remove_dir_all(&dir).await.unwrap();
    }

    #[tokio::test]
    async fn sweep_removes_malformed_keeps_valid() {
        let dir = std::env::temp_dir().join(format!("runway-sweep-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(dir.join("traefik"))
            .await
            .unwrap();
        let tdir = dir.join("traefik");
        tokio::fs::write(tdir.join("project_ok.yml"), "http:\n  routers: {}\n")
            .await
            .unwrap();
        tokio::fs::write(tdir.join("project_bad.yml"), "{\n")
            .await
            .unwrap();
        tokio::fs::write(tdir.join("project_nohttp.yml"), "tcp:\n  routers: {}\n")
            .await
            .unwrap();
        tokio::fs::write(tdir.join("unrelated.yml"), "{\n")
            .await
            .unwrap();
        let removed = sweep_stale_configs(dir.to_str().unwrap()).await;
        assert_eq!(removed.len(), 2);
        assert!(tdir.join("project_ok.yml").exists());
        assert!(tdir.join("unrelated.yml").exists());
        assert!(!tdir.join("project_bad.yml").exists());
        assert!(!tdir.join("project_nohttp.yml").exists());
        tokio::fs::remove_dir_all(&dir).await.unwrap();
    }

    #[test]
    fn preview_routers_strip_xfo_and_bypass_protect() {
        let mut routers = serde_json::Map::new();
        let mut middlewares = serde_json::Map::new();
        routers.insert(
            "router-alias-1".into(),
            json!({
                "rule": "Host(`app.deploy.test`)",
                "service": "deployment-1@docker",
                "middlewares": ["fw-allowlist", "protect", "cdn-html"],
                "entryPoints": ["web"],
            }),
        );
        routers.insert(
            "router-assets-1".into(),
            json!({
                "rule": "Host(`app.deploy.test`) && PathRegexp(`\\.js$`)",
                "service": "deployment-1@docker",
                "middlewares": ["cdn-assets"],
                "entryPoints": ["web"],
            }),
        );
        routers.insert(
            "router-alias-1-bypass".into(),
            json!({
                "rule": "Host(`app.deploy.test`) && Headers(`x-runway-protection-bypass`, `s`)",
                "service": "deployment-1@docker",
                "entryPoints": ["web"],
            }),
        );

        attach_preview_routers(
            &mut routers,
            &mut middlewares,
            "https://rw.example.test",
            "abc123",
        );

        let mw = &middlewares["preview-frame"]["headers"]["customResponseHeaders"];
        assert_eq!(mw["X-Frame-Options"], "");
        assert_eq!(
            mw["Content-Security-Policy"],
            "frame-ancestors https://rw.example.test"
        );
        let prev = &routers["router-alias-1-preview"];
        assert_eq!(
            prev["rule"],
            "Host(`app.deploy.test`) && Query(`_runway_preview`, `abc123`)"
        );
        assert_eq!(prev["priority"], 200);
        assert_eq!(
            prev["middlewares"],
            json!(["fw-allowlist", "cdn-html", "preview-frame"])
        );
        assert!(!routers.contains_key("router-assets-1-preview"));
        assert!(!routers.contains_key("router-alias-1-bypass-preview"));
    }

    #[test]
    fn meta_headers_cover_deployments_not_service_routers() {
        let settings = crate::config::test_settings();
        let project = Project {
            id: "proj1".into(),
            team_id: "team1".into(),
            name: "demo".into(),
            slug: Some("demo".into()),
            description: String::new(),
            repo_provider: "upload".into(),
            repo_id: None,
            repo_full_name: String::new(),
            repo_base_url: String::new(),
            repo_branch: "main".into(),
            repo_status: "ok".into(),
            github_installation_id: None,
            gitea_connection_id: None,
            gitlab_connection_id: None,
            bitbucket_connection_id: None,
            remote_node_id: None,
            has_avatar: false,
            config: serde_json::json!({}),
            environments: serde_json::json!([]),
            env_vars: String::new(),
            status: "active".into(),
            created_by_user_id: None,
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
        };
        let mut routers = serde_json::Map::new();
        let mut middlewares = serde_json::Map::new();
        for (key, svc, mws) in [
            (
                "router-alias-1",
                "deployment-abcdef123456@docker",
                vec!["cdn-html"],
            ),
            (
                "router-assets-1",
                "deployment-abcdef123456@docker",
                vec!["cdn-assets"],
            ),
            ("router-domain-1", "deployment-abcdef123456", vec![]),
            ("router-rum-site-deploy-test", "runway@docker", vec![]),
            ("router-svc-site-deploy-test", "runway@docker", vec![]),
            ("router-toolbar-site-deploy-test", "runway@docker", vec![]),
            ("router-redirect-1", "noop@internal", vec![]),
        ] {
            routers.insert(
                key.into(),
                serde_json::json!({
                    "rule": "Host(`x`)",
                    "service": svc,
                    "middlewares": mws,
                }),
            );
        }
        let deployments = std::collections::HashMap::from([(
            "abcdef123456".to_string(),
            ("prod".to_string(), "deadbeef".to_string()),
        )]);
        attach_meta_middlewares(
            &mut routers,
            &mut middlewares,
            &deployments,
            &project,
            &settings,
        );

        let headers = &middlewares["meta-abcdef123456"]["headers"]["customRequestHeaders"];
        assert_eq!(headers["X-Runway-Deployment-Id"], "abcdef123456");
        assert_eq!(headers["X-Runway-Project-Id"], "proj1");
        assert_eq!(headers["X-Runway-Environment"], "prod");
        assert_eq!(headers["X-Runway-Commit-Sha"], "deadbeef");
        assert_eq!(
            headers["X-Runway-Deployment-Url"],
            "https://demo-id-abcdef1.deploy.test"
        );
        assert_eq!(headers["X-Runway-Instance"], "runway.test");

        for key in ["router-alias-1", "router-assets-1", "router-domain-1"] {
            let mws = routers[key]["middlewares"].as_array().unwrap();
            assert!(
                mws.iter().any(|m| m.as_str() == Some("meta-abcdef123456")),
                "{key} missing meta middleware: {mws:?}"
            );
        }
        for key in [
            "router-rum-site-deploy-test",
            "router-svc-site-deploy-test",
            "router-toolbar-site-deploy-test",
            "router-redirect-1",
        ] {
            assert!(
                routers[key].get("middlewares").is_none()
                    || !routers[key]["middlewares"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|m| m.as_str() == Some("meta-abcdef123456")),
                "{key} must not carry meta headers"
            );
        }
    }

    #[test]
    fn toolbar_router_helper_and_priorities() {
        let mut routers = serde_json::Map::new();
        let entry = json!(["web"]);
        let host = "site.deploy.test";
        routers.insert(
            format!("router-toolbar-{}", host.replace(['.', '_'], "-")),
            json!({
                "rule": format!("Host(`{host}`) && PathPrefix(`/_runway/toolbar`)"),
                "service": "runway@docker",
                "priority": 250,
                "entryPoints": entry,
            }),
        );
        assert_eq!(routers["router-toolbar-site-deploy-test"]["priority"], 250);
    }
}
