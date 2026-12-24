-- Phase 10: managed app primitives. KV values live in Postgres; blob bytes
-- live under data_dir/blobs with metadata here. The existing storage.type
-- check was inline in 0006, hence the drop/re-add widen for 'blob'.

ALTER TABLE storage DROP CONSTRAINT IF EXISTS storage_type_check;
ALTER TABLE storage ADD CONSTRAINT storage_type_check
    CHECK (type IN ('database', 'volume', 'kv', 'queue', 'blob'));

CREATE TABLE kv_entry (
    project_id   VARCHAR(32) NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    key          TEXT NOT NULL,
    value        BYTEA NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, key)
);

CREATE TABLE blob_object (
    id           VARCHAR(32) PRIMARY KEY,
    project_id   VARCHAR(32) NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    key          TEXT NOT NULL,
    name         TEXT,
    content_type TEXT NOT NULL,
    size         BIGINT NOT NULL,
    path         TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, key)
);
CREATE INDEX ix_blob_object_project_created ON blob_object (project_id, created_at DESC);
