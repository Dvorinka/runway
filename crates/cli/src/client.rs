//! Persistent CLI config (~/.config/runway/config.json) and a thin
//! authenticated HTTP client over the Runway REST API.

use std::path::PathBuf;

use anyhow::{bail, Context};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Serialize, Deserialize, Default)]
pub struct CliConfig {
    /// Instance base URL, e.g. "https://runway.example.com".
    pub server: Option<String>,
    /// `ak_` API key from `runway bootstrap` or the dashboard.
    pub key: Option<String>,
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

pub fn save_config(cfg: &CliConfig) -> anyhow::Result<()> {
    let path = config_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(cfg)?)?;
    Ok(())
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
    /// Build from saved config; errors when `login` hasn't run.
    pub fn from_config() -> anyhow::Result<Self> {
        let cfg = load_config();
        let (Some(server), Some(key)) = (cfg.server, cfg.key) else {
            bail!("not logged in — run `runway login --server <url> --key <ak_...>`");
        };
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
