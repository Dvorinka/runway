-- Phase 9: agent-native ops layer — scoped API keys. An api_key may now be
-- bound to a single project (project_id NULL = global, today's behaviour)
-- and carry a scopes JSONB array so an MCP/CI key can be limited to the
-- operations it actually needs (e.g. ["services.read","cron.write"]).
ALTER TABLE api_key ADD COLUMN project_id VARCHAR(32)
    REFERENCES project(id) ON DELETE CASCADE;
ALTER TABLE api_key ADD COLUMN scopes JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX idx_api_key_project ON api_key(project_id);
