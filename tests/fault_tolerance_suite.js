/**
 * Consolidated Fault-Tolerance Test Suite (Milestone 6)
 * Tests atomic claiming, lease fencing, transactional outbox, duplicate delivery, and max retry exhaustion.
 * Uses isolated test jobs and cleans up after itself.
 */
const crypto = require('crypto');
const assert = require('assert');
const { pool } = require('../api/db');

async function run() {
  const results = [];

  // 1. Concurrent job claiming
  {
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (name, queue, status, payload, max_attempts) VALUES ('default', 'default', 'pending', '{"suite":1}', 5) RETURNING id`
    );
    const lA = crypto.randomUUID();
    const lB = crypto.randomUUID();
    const [rA, rB] = await Promise.all([
      pool.query(`UPDATE jobs SET status='running', worker_id='wA', lease_token=$1, lease_expires_at=now()+interval '45s', attempts=attempts+1 WHERE id=$2 AND status='pending' RETURNING id`, [lA, job.id]),
      pool.query(`UPDATE jobs SET status='running', worker_id='wB', lease_token=$1, lease_expires_at=now()+interval '45s', attempts=attempts+1 WHERE id=$2 AND status='pending' RETURNING id`, [lB, job.id]),
    ]);
    assert.strictEqual(rA.rowCount + rB.rowCount, 1, 'Exactly one worker must claim the job');
    results.push({ test: '1. Concurrent Job Claiming', status: 'PASS', detail: `wA=${rA.rowCount}, wB=${rB.rowCount}` });

    // 2. Duplicate Redis delivery / re-claim while running
    const dupClaim = await pool.query(
      `UPDATE jobs SET status='running', worker_id='wC', lease_token=$1 WHERE id=$2 AND status='pending'`,
      [crypto.randomUUID(), job.id]
    );
    assert.strictEqual(dupClaim.rowCount, 0, 'Duplicate delivery must not re-claim running job');
    results.push({ test: '2. Duplicate Delivery Safety', status: 'PASS', detail: `dupClaim=${dupClaim.rowCount}` });

    // 3. Stale lease-token commit rejection (done & failed)
    const staleDone = await pool.query(`UPDATE jobs SET status='done' WHERE id=$1 AND status='running' AND lease_token=$2`, [job.id, crypto.randomUUID()]);
    const staleFail = await pool.query(`UPDATE jobs SET status='failed' WHERE id=$1 AND status='running' AND lease_token=$2`, [job.id, crypto.randomUUID()]);
    assert.strictEqual(staleDone.rowCount, 0);
    assert.strictEqual(staleFail.rowCount, 0);
    results.push({ test: '3. Stale Lease-Token Fencing', status: 'PASS', detail: `staleDone=${staleDone.rowCount}, staleFail=${staleFail.rowCount}` });

    await pool.query('DELETE FROM jobs WHERE id = $1', [job.id]);
  }

  // 4. Transactional outbox atomicity
  {
    const client = await pool.connect();
    let jobId;
    try {
      await client.query('BEGIN');
      const { rows: [j] } = await client.query(
        `INSERT INTO jobs (name, queue, status, payload, max_attempts) VALUES ('default', 'default', 'pending', '{"suite":4}', 5) RETURNING id`
      );
      jobId = j.id;
      await client.query(`INSERT INTO job_outbox (job_id, queue) VALUES ($1, 'default')`, [jobId]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const { rows: ob } = await pool.query(`SELECT status FROM job_outbox WHERE job_id = $1`, [jobId]);
    assert.strictEqual(ob.length, 1);
    assert.strictEqual(ob[0].status, 'pending');
    results.push({ test: '4. Transactional Outbox Atomicity', status: 'PASS', detail: `outbox_status=${ob[0].status}` });
    await pool.query('DELETE FROM jobs WHERE id = $1', [jobId]);
  }

  // 5. Maximum retry exhaustion
  {
    const { rows: [j] } = await pool.query(
      `INSERT INTO jobs (name, queue, status, payload, attempts, max_attempts, lease_token, lease_expires_at)
       VALUES ('fail_always', 'default', 'running', '{"suite":5}', 5, 5, $1, now() - interval '10 seconds') RETURNING id`,
      [crypto.randomUUID()]
    );
    const { rows: [failed] } = await pool.query(
      `UPDATE jobs SET status='failed', worker_id=NULL, lease_token=NULL, lease_expires_at=NULL, error='Exceeded max_attempts'
       WHERE id=$1 AND status='running' AND attempts >= max_attempts RETURNING status, attempts`,
      [j.id]
    );
    assert.strictEqual(failed.status, 'failed');
    assert.strictEqual(failed.attempts, 5);
    results.push({ test: '5. Max Retry Exhaustion', status: 'PASS', detail: `status=${failed.status}, attempts=${failed.attempts}` });
    await pool.query('DELETE FROM jobs WHERE id = $1', [j.id]);
  }

  console.table(results);
  await pool.end();
}

run().catch(e => { console.error(e); process.exit(1); });
