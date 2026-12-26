-- MCP agent connection tracking: when an API key last initialized an MCP
-- session (or called an MCP tool). Shown on the Connect page.
ALTER TABLE api_key ADD COLUMN IF NOT EXISTS last_connected_at TIMESTAMPTZ;
