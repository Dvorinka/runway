//! Persistent CLI config (~/.config/runway/config.json) and a thin
//! authenticated HTTP client over the Runway REST API.

use std::path::PathBuf;

use anyhow::{bail, Context};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct Profile {
    pub server: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Default, Clone)]
pub struct CliConfig {
    /// Legacy single-server fields, mirrored from the active profile.
    #[serde(default)]
    pub server: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(default)]
    pub profiles: std::collections::BTreeMap<String, Profile>,
    #[serde(default)]
    pub active_profile: Option<String>,
}

static PROFILE_OVERRIDE: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// The global `--profile` flag wins over RUNWAY_PROFILE, which wins over the
/// stored active profile, which defaults to `default`.
pub fn set_profile_override(name: &str) {
    let _ = PROFILE_OVERRIDE.set(name.to_string());
}

pub fn active_profile_name(cfg: &CliConfig) -> String {
    if let Some(name) = PROFILE_OVERRIDE.get() {
        return name.clone();
    }
    if let Ok(name) = std::env::var("RUNWAY_PROFILE") {
        if !name.trim().is_empty() {
            return name.trim().to_string();
        }
    }
    cfg.active_profile
        .clone()
        .filter(|p| !p.trim().is_empty())
        .unwrap_or_else(|| "default".to_string())
}

/// Link file written by `runway link` into `<cwd>/.runway/project.json`.
#[derive(Debug, Serialize, Deserialize)]
pub struct LinkFile {
    pub project_id: String,
    pub project_name: Option<String>,
}

fn config_dir() -> PathBuf {
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        return PathBuf::from(xdg).join("runway");
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".config").join("runway")
}

pub fn config_path() -> PathBuf {
    config_dir().join("config.json")
}

pub fn load_config() -> CliConfig {
    std::fs::read_to_string(config_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Atomic write: temp file in the same directory, mode 0600, then rename.
pub fn save_config(cfg: &CliConfig) -> anyhow::Result<()> {
    let path = config_path();
    let dir = path.parent().context("config path has no parent")?;
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".config.json.tmp-{}", std::process::id()));
    std::fs::write(&tmp, serde_json::to_string_pretty(cfg)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(&tmp, &path)?;
    Ok(())
}

fn profile_for<'a>(cfg: &'a CliConfig, name: &str) -> Option<&'a Profile> {
    if let Some(p) = cfg.profiles.get(name) {
        return Some(p);
    }
    if name == "default" && (cfg.server.is_some() || cfg.key.is_some()) {
        // Legacy single-server config.
        return None;
    }
    None
}

/// Save (or replace) a named profile and make it active. Existing profiles
/// stay untouched. The legacy top-level fields mirror the active profile.
pub fn save_profile(name: &str, server: &str, key: &str) -> anyhow::Result<()> {
    let mut cfg = load_config();
    if cfg.profiles.is_empty() && (cfg.server.is_some() || cfg.key.is_some()) {
        cfg.profiles.insert(
            "default".into(),
            Profile {
                server: cfg.server.clone(),
                key: cfg.key.clone(),
            },
        );
    }
    let profile = Profile {
        server: Some(server.trim_end_matches('/').to_string()),
        key: Some(key.to_string()),
    };
    cfg.profiles.insert(name.to_string(), profile.clone());
    cfg.active_profile = Some(name.to_string());
    cfg.server = profile.server.clone();
    cfg.key = profile.key.clone();
    save_config(&cfg)
}

pub fn use_profile(name: &str) -> anyhow::Result<(String, String)> {
    let mut cfg = load_config();
    let (server, key) = profile_credentials(&cfg, name)?;
    cfg.active_profile = Some(name.to_string());
    cfg.server = Some(server.clone());
    cfg.key = Some(key.clone());
    save_config(&cfg)?;
    Ok((server, key))
}

pub fn delete_profile(name: &str) -> anyhow::Result<bool> {
    let mut cfg = load_config();
    if name == "default" {
        anyhow::bail!("the default profile cannot be deleted");
    }
    let removed = cfg.profiles.remove(name).is_some();
    if cfg.active_profile.as_deref() == Some(name) {
        cfg.active_profile = Some("default".into());
        if let Some(p) = cfg.profiles.get("default") {
            cfg.server = p.server.clone();
            cfg.key = p.key.clone();
        }
    }
    save_config(&cfg)?;
    Ok(removed)
}

fn profile_credentials(cfg: &CliConfig, name: &str) -> anyhow::Result<(String, String)> {
    let profile = profile_for(cfg, name);
    let profile_server = profile.and_then(|p| p.server.clone());
    let profile_key = profile.and_then(|p| p.key.clone());
    let server = if name == "default" {
        profile_server.or_else(|| cfg.server.clone())
    } else {
        profile_server
    };
    let key = if name == "default" {
        profile_key.or_else(|| cfg.key.clone())
    } else {
        profile_key
    };
    let Some(server) = server.filter(|s| !s.trim().is_empty()) else {
        anyhow::bail!(
            "profile '{name}' has no server — run `runway login --profile {name} --server <url>`"
        );
    };
    let Some(key) = key.filter(|s| !s.trim().is_empty()) else {
        anyhow::bail!(
            "profile '{name}' has no token — run `runway login --profile {name}`, set RUNWAY_TOKEN, or pipe a token with --token-stdin"
        );
    };
    Ok((server, key))
}

/// Resolve credentials: explicit env overrides (RUNWAY_SERVER/RUNWAY_TOKEN),
/// then the selected profile, then the active profile. Never logs the token.
pub fn resolve_credentials() -> anyhow::Result<(String, String, String)> {
    let cfg = load_config();
    let name = active_profile_name(&cfg);
    let env_server = std::env::var("RUNWAY_SERVER")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            std::env::var("RUNWAY_URL")
                .ok()
                .filter(|s| !s.trim().is_empty())
        });
    let env_key = std::env::var("RUNWAY_TOKEN")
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
        });
    if let (Some(server), Some(key)) = (env_server.clone(), env_key.clone()) {
        return Ok((server.trim_end_matches('/').to_string(), key, name));
    }
    let (stored_server, stored_key) = profile_credentials(&cfg, &name).unwrap_or_else(|e| {
        // Environment may supply one half; report the missing half clearly.
        if env_key.is_some() || env_server.is_some() {
            (String::new(), String::new())
        } else {
            eprintln!("{e}");
            (String::new(), String::new())
        }
    });
    let server = env_server.unwrap_or(stored_server);
    let key = env_key.unwrap_or(stored_key);
    if server.trim().is_empty() || key.trim().is_empty() {
        anyhow::bail!(
            "not logged in to profile '{name}' — run `runway login --server <url>` (email/password or --token-stdin), set RUNWAY_TOKEN, or pass `--profile <name>`"
        );
    }
    Ok((server.trim_end_matches('/').to_string(), key, name))
}

pub fn profile_list() -> Vec<(String, String, bool)> {
    let cfg = load_config();
    let active = active_profile_name(&cfg);
    let mut names: std::collections::BTreeSet<String> = cfg.profiles.keys().cloned().collect();
    if cfg.profiles.is_empty() && (cfg.server.is_some() || cfg.key.is_some()) {
        names.insert("default".into());
    }
    if names.is_empty() {
        names.insert("default".into());
    }
    names
        .into_iter()
        .map(|name| {
            let server = profile_for(&cfg, &name)
                .and_then(|p| p.server.clone())
                .or_else(|| {
                    if name == "default" {
                        cfg.server.clone()
                    } else {
                        None
                    }
                })
                .unwrap_or_default();
            let is_active = name == active;
            (name, server, is_active)
        })
        .collect()
}

/// Resolve `path` (relative to CWD) for `.runway/project.json`.
pub fn link_path() -> PathBuf {
    PathBuf::from(".runway").join("project.json")
}

pub fn load_link() -> anyhow::Result<LinkFile> {
    let path = link_path();
    let raw = match std::fs::read_to_string(&path) {
        Ok(r) => r,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => anyhow::bail!(
            "no linked project ({}) — run `runway link <project-id>`",
            path.display()
        ),
        Err(e) => return Err(e).with_context(|| format!("cannot read {}", path.display())),
    };
    serde_json::from_str(&raw).context("corrupt .runway/project.json")
}

pub fn save_link(link: &LinkFile) -> anyhow::Result<()> {
    let path = link_path();
    std::fs::create_dir_all(path.parent().unwrap())?;
    std::fs::write(&path, serde_json::to_string_pretty(link)?)?;
    Ok(())
}

pub struct Client {
    pub base: String,
    key: String,
    http: reqwest::Client,
}

impl Client {
    /// Build from the active profile or RUNWAY_SERVER / RUNWAY_TOKEN env.
    pub fn from_config() -> anyhow::Result<Self> {
        let (server, key, _profile) = resolve_credentials()?;
        Ok(Self::new(&server, &key))
    }

    pub fn new(server: &str, key: &str) -> Self {
        Self {
            base: server.trim_end_matches('/').to_string(),
            key: key.to_string(),
            http: reqwest::Client::new(),
        }
    }

    /// Configured instance base URL — used to compose user-facing links.
    pub fn base_url(&self) -> &str {
        &self.base
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base, path)
    }

    fn req(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, self.url(path))
            .bearer_auth(&self.key)
    }

    /// Decode an API error body (`{"error": "..."}`) or fall back to status.
    async fn decode(resp: reqwest::Response) -> anyhow::Result<Value> {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        if status.is_success() {
            return Ok(serde_json::from_str(&body).unwrap_or(Value::Null));
        }
        let detail = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| {
                v.get("error")
                    .or_else(|| v.get("detail"))
                    .or_else(|| v.get("message"))
                    .and_then(|e| e.as_str().map(String::from))
            })
            .unwrap_or_else(|| body.chars().take(300).collect());
        bail!("{} {}: {}", status.as_u16(), status.as_str(), detail);
    }

    pub async fn get(&self, path: &str) -> anyhow::Result<Value> {
        Self::decode(self.req(reqwest::Method::GET, path).send().await?).await
    }

    pub async fn post(&self, path: &str, body: &Value) -> anyhow::Result<Value> {
        Self::decode(
            self.req(reqwest::Method::POST, path)
                .json(body)
                .send()
                .await?,
        )
        .await
    }

    pub async fn patch(&self, path: &str, body: &Value) -> anyhow::Result<Value> {
        Self::decode(
            self.req(reqwest::Method::PATCH, path)
                .json(body)
                .send()
                .await?,
        )
        .await
    }

    pub async fn put(&self, path: &str, body: &Value) -> anyhow::Result<Value> {
        Self::decode(
            self.req(reqwest::Method::PUT, path)
                .json(body)
                .send()
                .await?,
        )
        .await
    }

    pub async fn delete(&self, path: &str) -> anyhow::Result<Value> {
        Self::decode(self.req(reqwest::Method::DELETE, path).send().await?).await
    }

    /// DELETE that preserves the status + body (for `409 requires_confirmation`).
    pub async fn delete_response(&self, path: &str) -> anyhow::Result<(u16, Value)> {
        let resp = self.req(reqwest::Method::DELETE, path).send().await?;
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        let body = serde_json::from_str(&text).unwrap_or(Value::Null);
        Ok((status, body))
    }

    /// Raw gzip body upload (deployment tarball) with optional idempotency SHA.
    pub async fn upload_with_sha(
        &self,
        path: &str,
        bytes: Vec<u8>,
        sha: Option<&str>,
    ) -> anyhow::Result<Value> {
        let mut req = self
            .req(reqwest::Method::POST, path)
            .header("content-type", "application/gzip");
        if let Some(sha) = sha {
            req = req.header("x-runway-upload-sha", sha);
        }
        Self::decode(req.body(bytes).send().await?).await
    }

    /// Stream a GET response straight to a file.
    pub async fn download_to(&self, path: &str, out: &std::path::Path) -> anyhow::Result<u64> {
        use tokio::io::AsyncWriteExt;
        let mut resp = self.req(reqwest::Method::GET, path).send().await?;
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            let detail = serde_json::from_str::<Value>(&body)
                .ok()
                .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from))
                .unwrap_or_else(|| body.chars().take(300).collect());
            bail!("{} {}: {}", status.as_u16(), status.as_str(), detail);
        }
        let mut file = tokio::fs::File::create(out).await?;
        let mut total = 0u64;
        while let Some(chunk) = resp.chunk().await? {
            file.write_all(&chunk).await?;
            total += chunk.len() as u64;
        }
        file.flush().await?;
        Ok(total)
    }

    /// Plain-text response (logs endpoint).
    pub async fn get_text(&self, path: &str) -> anyhow::Result<String> {
        let resp = self.req(reqwest::Method::GET, path).send().await?;
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            bail!("{} {}: {}", status.as_u16(), status.as_str(), body);
        }
        Ok(body)
    }
}

/// True when an API/network error is likely a transient edge/proxy timeout
/// (e.g. Cloudflare 502/503/504/524 or connection reset) worth retrying.
pub fn is_transient_error(err: &anyhow::Error) -> bool {
    if let Some(re) = err.downcast_ref::<reqwest::Error>() {
        if re.is_timeout() || re.is_connect() || re.is_request() || re.is_body() {
            return true;
        }
    }
    let msg = err.to_string();
    for code in ["429 ", "502 ", "503 ", "504 ", "520 ", "522 ", "524 "] {
        if msg.starts_with(code) {
            return true;
        }
    }
    let lower = msg.to_ascii_lowercase();
    lower.contains("timed out")
        || lower.contains("connection reset")
        || lower.contains("broken pipe")
        || lower.contains("unexpected eof")
}

#[cfg(test)]
mod tests {
    use super::is_transient_error;

    #[test]
    fn classifies_edge_timeouts_as_transient() {
        assert!(is_transient_error(&anyhow::anyhow!(
            "504 504: Gateway Time-out"
        )));
        assert!(is_transient_error(&anyhow::anyhow!("502 502: Bad Gateway")));
        assert!(is_transient_error(&anyhow::anyhow!(
            "503 503: Service Unavailable"
        )));
        assert!(is_transient_error(&anyhow::anyhow!(
            "524 524: A Timeout Occurred"
        )));
        assert!(is_transient_error(&anyhow::anyhow!(
            "429 429: Too Many Requests"
        )));
        assert!(is_transient_error(&anyhow::anyhow!(
            "connection reset by peer"
        )));
        assert!(!is_transient_error(&anyhow::anyhow!(
            "409 409: deployment already in progress"
        )));
        assert!(!is_transient_error(&anyhow::anyhow!(
            "400 400: empty upload body"
        )));
        assert!(!is_transient_error(&anyhow::anyhow!(
            "401 401: unauthorized"
        )));
    }
}
