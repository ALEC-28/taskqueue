-- 005_experiments.sql: Persistent multi-round FL experiments & per-round evaluation metrics
-- Safe, idempotent, preserves all existing records.

ALTER TABLE fl_rounds
  ADD COLUMN IF NOT EXISTS accuracy DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS loss DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS model_version INTEGER,
  ADD COLUMN IF NOT EXISTS total_samples INTEGER,
  ADD COLUMN IF NOT EXISTS experiment_id UUID;

CREATE TABLE IF NOT EXISTS fl_experiments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT,
  config JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('pending', 'running', 'done', 'partial', 'failed')),
  results JSONB,
  error TEXT,
  started_at TIMESTAMPTZ DEFAULT now(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fl_rounds_experiment_id ON fl_rounds(experiment_id);
