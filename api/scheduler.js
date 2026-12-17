const { query, pool } = require('./db');
const { enqueue } = require('./queue');
const { detectStaleClients, findReplacementClient } = require('./flClient');
const { syncRoundStatus } = require('./flRound');
const { broadcastJobUpdate } = require('./ws');

// Runs every 5s — atomically claims due delayed jobs and writes them to job_outbox
async function pollDelayedJobs() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: dueJobs } = await client.query(`
      SELECT id, name, queue, status, attempts, payload FROM jobs
      WHERE status = 'pending'
        AND run_at IS NOT NULL
        AND run_at <= now()
      ORDER BY run_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 50
    `);

    for (const job of dueJobs) {
      const { rows: updated } = await client.query(
        `UPDATE jobs SET run_at = NULL, updated_at = now() WHERE id = $1 RETURNING *`,
        [job.id]
      );
      await client.query(
        `INSERT INTO job_outbox (job_id, queue) VALUES ($1, $2)`,
        [job.id, job.queue]
      );
      if (updated[0]) broadcastJobUpdate(updated[0]);
      console.log(`[scheduler] ⏰ delayed job ${job.id.slice(0,8)}… due — queued in outbox (${job.queue})`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[scheduler] pollDelayedJobs error:', err.message);
  } finally {
    client.release();
  }
}

// Runs every 10s — refreshes simulated client heartbeats, marks stale manual clients offline, and reschedules active FL jobs
async function checkStaleFLClients() {
  try {
    // Keep active simulated clients' heartbeats fresh
    await query(`UPDATE fl_clients SET last_heartbeat = now() WHERE source = 'simulated' AND status = 'active'`);
    const staleClients = await detectStaleClients(30);
    if (staleClients.length > 0) {
      const ids = staleClients.map(c => c.client_id).join(', ');
      console.log(`[scheduler] ⚠️ Marked ${staleClients.length} FL client(s) offline (stale heartbeat): ${ids}`);

      for (const staleClient of staleClients) {
        // Find running FL jobs assigned to this stale client
        const activeJobs = await query(`
          SELECT * FROM jobs
          WHERE name = 'fl_training'
            AND status IN ('running', 'pending')
            AND (payload->>'client_id') = $1
        `, [staleClient.client_id]);

        for (const job of activeJobs) {
          const replacement = await findReplacementClient(staleClient.client_id);
          if (replacement) {
            console.log(`[scheduler] 🔄 Rescheduling FL job ${job.id.slice(0,8)} from stale client '${staleClient.client_id}' to replacement client '${replacement.client_id}'`);
            const updatedPayload = { ...job.payload, client_id: replacement.client_id };
            await query(`
              UPDATE jobs
              SET payload = $1, status = 'pending', worker_id = NULL, run_at = NULL, last_heartbeat = now()
              WHERE id = $2
            `, [JSON.stringify(updatedPayload), job.id]);
            await enqueue(job.queue, job.id);
          } else {
            console.log(`[scheduler] ⚠️ No replacement client available for stale job ${job.id.slice(0,8)} (client: ${staleClient.client_id})`);
          }
        }
      }
    }
  } catch (err) {
    console.error('[scheduler] FL health monitor error:', err.message);
  }
}

let delayedTimer = null;
let flClientTimer = null;
let flRoundTimer = null;
let stalledJobTimer = null;
let outboxTimer = null;

async function dispatchOutbox() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: pending } = await client.query(`
      SELECT id, job_id, queue, attempts
      FROM job_outbox
      WHERE status = 'pending'
      ORDER BY created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 50
    `);

    for (const row of pending) {
      try {
        await enqueue(row.queue, row.job_id);
        await client.query(
          `UPDATE job_outbox SET status = 'published', published_at = now(), last_error = NULL WHERE id = $1`,
          [row.id]
        );
      } catch (pubErr) {
        await client.query(
          `UPDATE job_outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1`,
          [row.id, pubErr.message]
        );
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[scheduler] outbox dispatch error:', err.message);
  } finally {
    client.release();
  }
}

async function reapStalledJobs() {
  try {
    const stalled = await query(`
      SELECT id, queue, attempts, max_attempts, lease_token
      FROM jobs
      WHERE status = 'running'
        AND COALESCE(lease_expires_at, last_heartbeat + interval '45 seconds') < now()
      LIMIT 25
    `);

    for (const job of stalled) {
      const maxAttempts = job.max_attempts || 5;
      const leaseCond = job.lease_token ? `lease_token = $3` : `lease_token IS NULL`;
      const baseParams = job.lease_token ? [job.id, job.lease_token] : [job.id];

      if ((job.attempts || 0) < maxAttempts) {
        const backoffSec = Math.pow(2, job.attempts || 1);
        const params = job.lease_token ? [job.id, backoffSec, job.lease_token] : [job.id, backoffSec];
        const [requeued] = await query(`
          UPDATE jobs
          SET status = 'pending',
              worker_id = NULL,
              lease_token = NULL,
              lease_expires_at = NULL,
              run_at = now() + ($2 || ' seconds')::interval,
              last_heartbeat = now(),
              error = 'Recovered from expired lease (requeued with backoff)'
          WHERE id = $1 AND status = 'running' AND ${leaseCond}
          RETURNING *
        `, params);
        if (requeued) {
          broadcastJobUpdate(requeued);
          console.log(`[scheduler] 🔄 Reaped expired lease ${job.id.slice(0, 8)}… -> pending (backoff ${backoffSec}s)`);
        }
      } else {
        const [failed] = await query(`
          UPDATE jobs
          SET status = 'failed',
              worker_id = NULL,
              lease_token = NULL,
              lease_expires_at = NULL,
              error = 'Exceeded max_attempts after lease expiry',
              updated_at = now()
          WHERE id = $1 AND status = 'running' AND ${job.lease_token ? 'lease_token = $2' : 'lease_token IS NULL'}
          RETURNING *
        `, baseParams);
        if (failed) {
          broadcastJobUpdate(failed);
          console.log(`[scheduler] ❌ Expired lease ${job.id.slice(0, 8)}… exceeded max_attempts (${maxAttempts}) -> failed`);
        }
      }
    }
  } catch (err) {
    console.error('[scheduler] stalled-job reaper error:', err.message);
  }
}

async function pollRunningFLRounds() {
  try {
    const runningRounds = await query(`SELECT id FROM fl_rounds WHERE status = 'running'`);
    for (const r of runningRounds) {
      await syncRoundStatus(r.id);
    }
  } catch (err) {
    console.error('[scheduler] FL round sync error:', err.message);
  }
}

function startScheduler() {
  if (delayedTimer) clearInterval(delayedTimer);
  if (flClientTimer) clearInterval(flClientTimer);
  if (flRoundTimer) clearInterval(flRoundTimer);
  if (stalledJobTimer) clearInterval(stalledJobTimer);
  if (outboxTimer) clearInterval(outboxTimer);
  delayedTimer = setInterval(pollDelayedJobs, 5000);
  flClientTimer = setInterval(checkStaleFLClients, 10000);
  flRoundTimer = setInterval(pollRunningFLRounds, 5000);
  stalledJobTimer = setInterval(reapStalledJobs, 15000);
  outboxTimer = setInterval(dispatchOutbox, 2000);
  console.log('[scheduler] delayed job scheduler running every 5s');
  console.log('[scheduler] FL client health monitor running every 10s');
  console.log('[scheduler] FL round auto-sync running every 5s');
  console.log('[scheduler] stalled-job reaper running every 15s');
  console.log('[scheduler] transactional outbox dispatcher running every 2s');
}

module.exports = { startScheduler, pollDelayedJobs, checkStaleFLClients, pollRunningFLRounds, reapStalledJobs, dispatchOutbox };

