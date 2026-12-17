-- Migration 004: Add cancellation support, priority, and description to jobs table
-- Idempotent and non-destructive.

BEGIN;

-- 1. Expand jobs status check constraint to include 'cancelled'
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_status_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_status_check
  CHECK (status IN ('pending', 'running', 'done', 'failed', 'retrying', 'cancelled'));

-- 2. Add optional description and priority columns
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS priority TEXT DEFAULT 'default';

COMMIT;

