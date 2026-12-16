-- 006_workers_table.sql: Persistent worker registry table for worker/index.js
-- Safe, idempotent, preserves all existing data.

CREATE TABLE IF NOT EXISTS workers (
  worker_id TEXT PRIMARY KEY,
  hostname TEXT,
  status TEXT NOT NULL DEFAULT 'healthy',
  queues TEXT[],
  current_job_id UUID,
  last_seen_at TIMESTAMPTZ DEFAULT now(),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
