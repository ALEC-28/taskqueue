const { Pool } = require('pg');
(async () => {
  const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: process.env.POSTGRES_PORT || 55432,
    user: process.env.POSTGRES_USER || 'admin',
    password: process.env.POSTGRES_PASS || 'secret',
    database: process.env.POSTGRES_DB || 'taskqueue',
  });
  const sql = `
-- Add missing reliability_prior column (numeric)
ALTER TABLE fl_clients ADD COLUMN IF NOT EXISTS reliability_prior NUMERIC DEFAULT 0.7;
-- Extend status check constraint to include 'active'
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fl_clients_status_check') THEN
    ALTER TABLE fl_clients DROP CONSTRAINT fl_clients_status_check;
  END IF;
END $$;
ALTER TABLE fl_clients ADD CONSTRAINT fl_clients_status_check CHECK (status IN ('available','busy','unhealthy','offline','active'));
`;
  try {
    await pool.query(sql);
    console.log('Schema fixes applied successfully');
  } catch (e) {
    console.error('Error applying schema fixes:', e);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();

