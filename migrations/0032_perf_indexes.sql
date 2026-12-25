-- Phase 11 T-12: composite / partial indexes for the measured hot paths
-- (job claim, notification feed, deployment index, usage windows, RUM and
-- analytics aggregates, project/team ownership, routing and audit pages).
-- Idempotent so applying over an already-indexed database is safe.

-- Atomic job claim: pending rows ordered by run_at, id.
CREATE INDEX IF NOT EXISTS ix_job_pending_run_id
    ON job (run_at, id) WHERE status = 'pending';

-- Notification feed and unread count.
CREATE INDEX IF NOT EXISTS ix_notification_user_created
    ON notification (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_notification_user_unread
    ON notification (user_id) WHERE NOT read;

-- Global deployment index (newest first across accessible projects).
CREATE INDEX IF NOT EXISTS ix_deployment_created
    ON deployment (created_at DESC);

-- Per-project completed-deployment usage windows.
CREATE INDEX IF NOT EXISTS ix_deployment_completed_project
    ON deployment (project_id, conclusion, created_at DESC)
    WHERE conclusion IS NOT NULL;

-- Covering metric read for bandwidth and sparkline queries.
CREATE INDEX IF NOT EXISTS ix_deployment_metric_dep_ts_cover
    ON deployment_metric (deployment_id, ts DESC)
    INCLUDE (net_rx, net_tx, cpu_pct, mem_used, pids);

-- Covering RUM read for p75 aggregates and per-path series.
CREATE INDEX IF NOT EXISTS ix_rum_event_project_ts_cover
    ON rum_event (project_id, ts DESC)
    INCLUDE (path, lcp, fcp, inp, cls, ttfb);

-- Covering analytics read grouped by kind/path/day/referrer.
CREATE INDEX IF NOT EXISTS ix_analytics_event_project_kind_ts_cover
    ON analytics_event (project_id, kind, ts DESC)
    INCLUDE (path, referrer, visitor, name);

-- Team project lookup (active only).
CREATE INDEX IF NOT EXISTS ix_project_team_active
    ON project (team_id) WHERE status = 'active';

-- Alias routing lookup by type/value.
CREATE INDEX IF NOT EXISTS ix_alias_type_value
    ON alias (type, value);

-- Active domains per project.
CREATE INDEX IF NOT EXISTS ix_domain_project_active
    ON domain (project_id) WHERE status = 'active';

-- Team audit pages ordered by created_at + id cursor.
CREATE INDEX IF NOT EXISTS ix_audit_team_created
    ON audit_log (team_id, created_at DESC, id DESC);
