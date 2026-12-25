use bollard::Docker;
use runway_core::crypto::Crypto;
use runway_core::events::EventBus;
use runway_core::github::GithubService;
use runway_core::logs::LogStore;
use runway_core::Settings;
use serde_json::Value;
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Small bounded TTL cache for preview probe results. Keyed by deployment
/// id + prefer mode so repeated `LivePreview` polls avoid re-probing.
#[derive(Clone)]
pub struct PreviewCache {
    inner: Arc<Mutex<HashMap<String, (Instant, Value)>>>,
    ttl: Duration,
    cap: usize,
}

impl Default for PreviewCache {
    fn default() -> Self {
        Self::new(Duration::from_secs(60), 512)
    }
}

impl PreviewCache {
    pub fn new(ttl: Duration, cap: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
            ttl,
            cap: cap.max(1),
        }
    }

    pub fn get(&self, key: &str) -> Option<Value> {
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let (at, value) = map.get(key)?;
        if at.elapsed() >= self.ttl {
            map.remove(key);
            return None;
        }
        Some(value.clone())
    }

    pub fn insert(&self, key: String, value: Value) {
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= self.cap && !map.contains_key(&key) {
            if let Some(oldest) = map
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(k, _)| k.clone())
            {
                map.remove(&oldest);
            }
        }
        map.insert(key, (Instant::now(), value));
    }
}

/// Short-lived in-process response cache for private weak-ETag polls.
/// Entries are keyed by user + query and only served while the global
/// event-bus generation is unchanged (and for at most 5s), so mutations
/// invalidate them immediately without serializing or hitting SQL again.
#[derive(Clone)]
pub struct EtagCache {
    inner: Arc<Mutex<HashMap<String, CachedEtag>>>,
    cap: usize,
    ttl: Duration,
}

#[derive(Clone)]
pub struct CachedEtag {
    pub generation: u64,
    pub etag: String,
    pub body: Vec<u8>,
    pub at: Instant,
}

impl Default for EtagCache {
    fn default() -> Self {
        Self::new(Duration::from_secs(5), 256)
    }
}

impl EtagCache {
    pub fn new(ttl: Duration, cap: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
            cap: cap.max(1),
            ttl,
        }
    }

    pub fn get(&self, key: &str, generation: u64) -> Option<CachedEtag> {
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let valid = map
            .get(key)
            .is_some_and(|entry| entry.generation == generation && entry.at.elapsed() < self.ttl);
        if !valid {
            map.remove(key);
            return None;
        }
        map.get(key).cloned()
    }

    pub fn put(&self, key: String, entry: CachedEtag) {
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= self.cap && !map.contains_key(&key) {
            if let Some(oldest) = map
                .iter()
                .min_by_key(|(_, entry)| entry.at)
                .map(|(k, _)| k.clone())
            {
                map.remove(&oldest);
            }
        }
        map.insert(key, entry);
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub settings: Settings,
    pub bus: EventBus,
    pub crypto: Crypto,
    /// Always present — `configured()` reports whether app credentials
    /// exist (env or DB-registered); registration hot-patches in place.
    pub github: GithubService,
    pub logs: LogStore,
    /// Optional — Cloudflare tunnel handlers degrade when absent.
    pub docker: Option<Docker>,
    /// Shared pooled outbound HTTP clients (general + probe).
    pub http: reqwest::Client,
    pub http_probe: reqwest::Client,
    /// Bounded 60s preview-probe cache.
    pub preview_cache: PreviewCache,
    /// Generation-checked private ETag response cache.
    pub etag_cache: EtagCache,
    /// Wakes the job worker after in-process enqueues.
    pub job_notify: Arc<tokio::sync::Notify>,
    /// Failed-login throttle: email → (failures, locked-until). In-memory —
    /// the binary is single-process, and a restart clearing it is fine.
    pub login_attempts: std::sync::Arc<
        std::sync::Mutex<std::collections::HashMap<String, (u32, std::time::Instant)>>,
    >,
    /// Active Streamable HTTP MCP sessions: session_id → (user_id, last_seen).
    pub mcp_sessions: std::sync::Arc<
        std::sync::Mutex<std::collections::HashMap<String, (i64, std::time::Instant)>>,
    >,
    /// Service-plane fixed-window counters: bucket → (count, window-epoch-hour).
    /// In-memory like login_attempts — the binary is single-process.
    pub service_rates:
        std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, (u32, u64)>>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_cache_expires_and_evicts() {
        let cache = PreviewCache::new(Duration::from_millis(20), 2);
        cache.insert("a".into(), Value::from(1));
        cache.insert("b".into(), Value::from(2));
        assert_eq!(cache.get("a"), Some(Value::from(1)));
        cache.insert("c".into(), Value::from(3));
        assert_eq!(cache.get("b"), Some(Value::from(2)));
        assert_eq!(cache.get("c"), Some(Value::from(3)));
        let expired = PreviewCache::new(Duration::from_millis(1), 2);
        expired.insert("a".into(), Value::from(1));
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(expired.get("a"), None);
    }
}
