-- Phase 10: service-plane credentials. Raw tokens are needed for deploy-time
-- env injection, so rows carry AES-GCM ciphertext plus a sha256 lookup hash.

CREATE TABLE service_token (
    id           VARCHAR(32) PRIMARY KEY,
    project_id   VARCHAR(32) NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('secret', 'publishable')),
    token_enc    TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ
);

CREATE UNIQUE INDEX ux_service_token_live
    ON service_token (project_id, kind)
    WHERE revoked_at IS NULL;
CREATE INDEX ix_service_token_project ON service_token (project_id);
