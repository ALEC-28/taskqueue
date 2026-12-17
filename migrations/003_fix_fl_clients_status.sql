-- Migration 003: Expand fl_clients status check constraint safely
-- Preserves existing client data while supporting all operational states across O1 and O2.

BEGIN;

ALTER TABLE fl_clients DROP CONSTRAINT IF EXISTS fl_clients_status_check;

ALTER TABLE fl_clients
  ADD CONSTRAINT fl_clients_status_check
    CHECK (status IN ('active', 'busy', 'available', 'inactive', 'unhealthy', 'offline', 'blacklisted'));

COMMIT;

