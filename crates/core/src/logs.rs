//! File-tail log storage — replaces Loki + Alloy.
//!
//! Each deployment appends to `<data_dir>/logs/<deployment_id>.log`.
//! Lines are also broadcast on `deployment:{id}:logs` for SSE streaming.
//! Line format on disk: `<rfc3339>\t<stream>\t<text>` — streams are
//! `system` (worker messages), `runtime` (container output), and `step`
//! (lifecycle phase markers the UI groups on).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use chrono::Utc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::error::Result;
use crate::events::EventBus;

#[derive(Clone)]
pub struct LogStore {
    dir: PathBuf,
    bus: EventBus,
    /// Per-deployment secret values scrubbed from every stored/broadcast
    /// line. A build or app that echoes its environment must not leak
    /// credentials into logs, SSE streams, or support exports.
    redactions: Arc<RwLock<HashMap<String, Vec<String>>>>,
}

impl LogStore {
    pub fn new(data_dir: &str, bus: EventBus) -> Self {
        Self {
            dir: Path::new(data_dir).join("logs"),
            bus,
            redactions: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub fn path(&self, deployment_id: &str) -> PathBuf {
        self.dir.join(format!("{deployment_id}.log"))
    }

    /// Register secret values for a deployment; later log lines replace
    /// every occurrence with `[REDACTED]`. Short values are ignored so
    /// ordinary words are not mangled.
    pub fn set_redactions(&self, deployment_id: &str, secrets: &[String]) {
        let mut values: Vec<String> = secrets
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| s.len() >= 4)
            .collect();
        values.sort_by_key(|s| std::cmp::Reverse(s.len()));
        values.dedup();
        if let Ok(mut map) = self.redactions.write() {
            if values.is_empty() {
                map.remove(deployment_id);
            } else {
                map.insert(deployment_id.to_string(), values);
            }
        }
    }

    /// Scrub registered secrets from an arbitrary string (error reasons).
    pub fn redact(&self, deployment_id: &str, text: &str) -> String {
        let Some(values) = self
            .redactions
            .read()
            .ok()
            .and_then(|m| m.get(deployment_id).cloned())
        else {
            return text.to_string();
        };
        redact_values(text, &values)
    }

    pub fn clear_redactions(&self, deployment_id: &str) {
        if let Ok(mut map) = self.redactions.write() {
            map.remove(deployment_id);
        }
    }

    /// Append a build/system log line; broadcasts to SSE subscribers.
    pub async fn append(&self, deployment_id: &str, stream: &str, text: &str) -> Result<()> {
        let clean = self.redact(deployment_id, text);
        let line = format!("{}\t{}\t{}", Utc::now().to_rfc3339(), stream, clean);
        tokio::fs::create_dir_all(&self.dir).await?;
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.path(deployment_id))
            .await?;
        file.write_all(line.as_bytes()).await?;
        file.write_all(b"\n").await?;
        self.bus.publish_line(&scope(deployment_id), &line);
        Ok(())
    }

    /// Step boundary marker (`prepare`/`deploy`/`finalize` — the
    /// CONTEXT.md lifecycle phases). Written as a `step`-stream line so
    /// the UI can group and collapse the stream per phase; plain-text
    /// consumers see it as an ordinary line.
    pub async fn step(&self, deployment_id: &str, step: &str) {
        if let Err(e) = self.append(deployment_id, "step", step).await {
            tracing::warn!(deployment_id, error = %e, "failed to write step marker");
        }
    }

    /// Convenience wrapper for status/progress lines.
    pub async fn info(&self, deployment_id: &str, text: &str) {
        if let Err(e) = self.append(deployment_id, "system", text).await {
            tracing::warn!(deployment_id, error = %e, "failed to write deployment log");
        }
    }

    /// Append a raw container-log line (stdout/stderr tail).
    pub async fn append_raw(&self, deployment_id: &str, stream: &str, text: &str) {
        if let Err(e) = self.append(deployment_id, stream, text).await {
            tracing::warn!(deployment_id, error = %e, "failed to write container log");
        }
    }

    /// Delete log files untouched for `days` — Loki-retention
    /// equivalent for the file store.
    pub async fn prune_older_than(&self, days: u64) -> usize {
        let cutoff =
            std::time::SystemTime::now() - std::time::Duration::from_secs(days * 24 * 3600);
        let mut removed = 0;
        let Ok(mut entries) = tokio::fs::read_dir(&self.dir).await else {
            return 0;
        };
        while let Ok(Some(entry)) = entries.next_entry().await {
            let stale = entry
                .metadata()
                .await
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|m| m < cutoff)
                .unwrap_or(false);
            if stale && tokio::fs::remove_file(entry.path()).await.is_ok() {
                removed += 1;
            }
        }
        removed
    }

    /// Read the last `n` lines of a deployment log.
    pub async fn tail(&self, deployment_id: &str, n: usize) -> Result<Vec<String>> {
        let path = self.path(deployment_id);
        if !path.exists() {
            return Ok(vec![]);
        }
        let file = tokio::fs::File::open(path).await?;
        let mut reader = BufReader::new(file).lines();
        let mut lines = std::collections::VecDeque::with_capacity(n.min(8192));
        while let Some(line) = reader.next_line().await? {
            if lines.len() == n {
                lines.pop_front();
            }
            lines.push_back(line);
        }
        Ok(lines.into_iter().collect())
    }
}

fn redact_values(text: &str, values: &[String]) -> String {
    let mut out = text.to_string();
    for v in values {
        if out.contains(v.as_str()) {
            out = out.replace(v.as_str(), "[REDACTED]");
        }
    }
    out
}

pub fn scope(deployment_id: &str) -> String {
    format!("deployment:{deployment_id}:logs")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_registered_values_longest_first() {
        let dir = std::env::temp_dir().join(format!("runway-logs-test-{}", uuid::Uuid::new_v4()));
        let store = LogStore::new(dir.to_str().unwrap(), EventBus::default());
        store.set_redactions(
            "dep1",
            &["secret-value".into(), "secret".into(), "abc".into()],
        );
        assert_eq!(
            store.redact("dep1", "x secret-value y secret z abc"),
            "x [REDACTED] y [REDACTED] z abc"
        );
        assert_eq!(store.redact("dep2", "secret-value"), "secret-value");
        store.clear_redactions("dep1");
        assert_eq!(store.redact("dep1", "secret-value"), "secret-value");
        let _ = std::fs::remove_dir_all(dir);
    }
}
