use bollard::Docker;
use runway_core::crypto::Crypto;
use runway_core::events::EventBus;
use runway_core::github::GithubService;
use runway_core::logs::LogStore;
use runway_core::Settings;
use sqlx::PgPool;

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
