-- 007_leases_and_outbox.sql: Fenced job leases and transactional outbox
-- Non-destructive, idempotent, preserves all existing jobs and experiments.

ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS lease_token UUID,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS job_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  queue TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  published_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_jobs_lease_expiry
  ON jobs (status, lease_expires_at)
  WHERE status = 'running';

CREATE INDEX IF NOT EXISTS idx_jobs_pending_run_at
  ON jobs (status, run_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_job_outbox_pending
  ON job_outbox (status, created_at)
  WHERE status = 'pending';
