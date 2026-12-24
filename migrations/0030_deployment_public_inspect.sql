-- Phase 9: per-deployment manifest + usage. Opt-in flag exposes the
-- metadata-only manifest unauthenticated for status pages/demos.
ALTER TABLE deployment ADD COLUMN IF NOT EXISTS public_inspect BOOLEAN NOT NULL DEFAULT false;
