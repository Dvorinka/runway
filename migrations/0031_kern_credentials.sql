-- Phase 9 T-09: per-team KERN executor credentials. One row per team;
-- token encrypted at rest (AES-GCM) and never returned by the API.
CREATE TABLE IF NOT EXISTS kern_credential (
    team_id VARCHAR(32) PRIMARY KEY REFERENCES team(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    token_enc TEXT NOT NULL,
    project VARCHAR(255) NOT NULL,
    updated_by_user_id BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
