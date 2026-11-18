const { Pool } = require('pg');
(async () => {
  const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: process.env.POSTGRES_PORT || 55432,
    database: process.env.POSTGRES_DB || 'taskqueue',
    user: process.env.POSTGRES_USER || 'admin',
    password: process.env.POSTGRES_PASS || 'secret',
  });
  const sql = `
-- FL Rounds
CREATE TABLE IF NOT EXISTS fl_rounds (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_number  INT NOT NULL,
    strategy      TEXT NOT NULL DEFAULT 'intelligent' CHECK (strategy IN ('intelligent','random','epsilon_greedy')),
    k             INT NOT NULL DEFAULT 3,
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
    started_at    TIMESTAMPTZ,
    completed_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fl_rounds_number   ON fl_rounds(round_number);
CREATE INDEX IF NOT EXISTS idx_fl_rounds_strategy ON fl_rounds(strategy);

-- FL Round Clients
CREATE TABLE IF NOT EXISTS fl_round_clients (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_id      UUID NOT NULL REFERENCES fl_rounds(id) ON DELETE CASCADE,
    client_id     TEXT NOT NULL,
    score         NUMERIC(8,4) NOT NULL DEFAULT 0,
    breakdown     JSONB NOT NULL,
    weights_used  JSONB NOT NULL,
    rank          INT NOT NULL,
    selected      BOOLEAN NOT NULL DEFAULT false,
    reason        TEXT,
    strategy      TEXT NOT NULL,
    created_at    TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fl_round_clients_round   ON fl_round_clients(round_id);
CREATE INDEX IF NOT EXISTS idx_fl_round_clients_client  ON fl_round_clients(client_id);
CREATE INDEX IF NOT EXISTS idx_fl_round_clients_selected ON fl_round_clients(selected);

-- FL Selection Results (historic)
CREATE TABLE IF NOT EXISTS fl_selection_results (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_id             UUID NOT NULL REFERENCES fl_rounds(id) ON DELETE CASCADE,
    client_id            TEXT NOT NULL,
    reliability_score    NUMERIC(8,4) NOT NULL DEFAULT 0,
    compute_score        NUMERIC(8,4) NOT NULL DEFAULT 0,
    network_score        NUMERIC(8,4) NOT NULL DEFAULT 0,
    data_quality_score   NUMERIC(8,4) NOT NULL DEFAULT 0,
    availability_score   NUMERIC(8,4) NOT NULL DEFAULT 0,
    total_score          NUMERIC(8,4) NOT NULL DEFAULT 0,
    rank                 INT NOT NULL,
    selected             BOOLEAN NOT NULL DEFAULT false,
    created_at           TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fl_selection_round  ON fl_selection_results(round_id);
CREATE INDEX IF NOT EXISTS idx_fl_selection_client ON fl_selection_results(client_id);
`;
  try {
    await pool.query(sql);
    console.log('Schema applied successfully');
  } catch (e) {
    console.error('Error applying schema:', e);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();

