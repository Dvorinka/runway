//! Shared pooled HTTP clients.
//!
//! Constructing a `reqwest::Client` builds a new connection pool and TLS
//! backend; hot paths (preview probes, webhooks, health checks, upload
//! imports) reuse these process-wide clients instead.

use std::time::Duration;

/// General-purpose outbound HTTP client for API/worker integrations.
pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

/// Short-timeout probe client for preview/health/open-graph requests.
pub fn probe_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::limited(3))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}
