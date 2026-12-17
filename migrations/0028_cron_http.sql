-- Phase 9: agent-native ops layer — cron jobs gain an HTTP kind so a
-- scheduled job can hit an arbitrary URL (webhook, external API, etc.)
-- instead of only triggering a redeploy. kind defaults to 'deploy'
-- (existing behaviour). HTTP jobs carry a path/method and an encrypted
-- secret; last_status / last_error record the most recent run outcome.
ALTER TABLE cron_job ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'deploy'
    CHECK (kind IN ('deploy', 'http'));
ALTER TABLE cron_job ADD COLUMN http_path VARCHAR(500);
ALTER TABLE cron_job ADD COLUMN http_method VARCHAR(10) DEFAULT 'POST'
    CHECK (http_method IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE'));
ALTER TABLE cron_job ADD COLUMN secret_enc TEXT;
ALTER TABLE cron_job ADD COLUMN last_status VARCHAR(50);
ALTER TABLE cron_job ADD COLUMN last_error TEXT;
