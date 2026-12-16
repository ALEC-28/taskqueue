require('dotenv').config();
const Redis = require('ioredis');
const http = require('http');
const { Pool } = require('pg');
const os = require('os');
const crypto = require('crypto');
const { findReplacementClient } = require('../api/flClient');

// ── Connections ────────────────────────────────────────────
const redisConfig = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  retryStrategy: (times) => Math.min(times * 200, 2000),
  maxRetriesPerRequest: null,
  family: 4,
};

// Define a UUID based worker identifier before creating Redis connections
const WORKER_ID = crypto.randomUUID();

// 1. Dedicated non-blocking Redis connection for heartbeats, presence, and enqueuing
const redisClient = new Redis({ ...redisConfig, name: `worker:${WORKER_ID}:client` });
redisClient.on('connect', () => console.log('[worker:redisClient] connected'));
redisClient.on('error', (err) => console.error('[worker:redisClient] error:', err.message));

// 2. Dedicated blocking Redis connection solely for BRPOP
const redisBlocking = new Redis({ ...redisConfig, name: `worker:${WORKER_ID}:blocking` });
redisBlocking.on('connect', () => console.log('[worker:redisBlocking] connected'));
redisBlocking.on('error', (err) => console.error('[worker:redisBlocking] error:', err.message));

// 3. PostgreSQL connection pool
const db = new Pool({
  host: process.env.POSTGRES_HOST || '127.0.0.1',
  port: parseInt(process.env.POSTGRES_PORT || '55432', 10),
  database: process.env.POSTGRES_DB || 'taskqueue',
  user: process.env.POSTGRES_USER || 'admin',
  password: process.env.POSTGRES_PASS || 'secret',
});
db.on('error', (err) => console.error('[worker:db] unexpected error:', err.message));

const QUEUES = ['queue:high', 'queue:default', 'queue:low'];
const PRESENCE_TTL = 15;           // Redis presence key expires after 15s
const PRESENCE_INTERVAL = 5000;    // ping presence every 5s
const HEARTBEAT_INTERVAL = 10_000; // ping every 10s during job execution
const HEARTBEAT_TTL = 35;          // Redis job heartbeat key expires after 35s
const STALE_THRESHOLD = 30;        // jobs with no heartbeat for 30s get requeued
const SCHEDULER_INTERVAL = 30_000; // check for stale jobs every 30s

let isShuttingDown = false;
let presenceTimer = null;
let schedulerTimer = null;

console.log(`[worker] starting — id: ${WORKER_ID}`);
console.log(`[worker] listening on queues: ${QUEUES.join(', ')}`);

// ── Task Handlers ──────────────────────────────────────────
const handlers = {
  send_welcome_email: async (payload) => {
    console.log(`  → sending welcome email to ${payload.to || 'user'}`);
    await sleep(300);
  },

  resize_image: async (payload) => {
    console.log(`  → resizing image ${payload.image_id}`);
    await sleep(500);
  },

  generate_invoice: async (payload) => {
    console.log(`  → generating invoice for order ${payload.order_id}`);
    await sleep(800);
  },

  // Slow job — useful for testing heartbeat (takes 25s)
  slow_job: async (payload) => {
    console.log(`  → running slow job for 25s...`);
    await sleep(25_000);
    console.log(`  → slow job complete`);
  },

  fail_always: async (payload) => {
    throw new Error('intentional failure for retry demo');
  },

  fl_training: async (payload) => {
    const {
      client_id,
      fl_round = 1,
      run_id = `fl_run_${fl_round}`,
      model_version = fl_round - 1,
      step_id = `step_${fl_round}_${client_id}_${Date.now()}`,
      algorithm = 'fedavg',
      mu = 0.01,
      dataset = 'pathmnist',
      num_clients = 5,
      alpha = 0.5,
      partition_index = 0,
      distribution = 'non_iid',
      local_epochs = 1,
      lr = 0.01,
      batch_size = 64,
      should_fail = false,
    } = payload;

    console.log(`  → [FL] Starting round ${fl_round} training task on client '${client_id}' (algo=${algorithm}, dataset=${dataset})`);

    if (client_id) {
      await db.query(`UPDATE fl_clients SET status = 'busy', last_heartbeat = now() WHERE client_id = $1`, [client_id]);
    }

    if (should_fail) {
      throw new Error(`FL training simulated failure on client ${client_id} for round ${fl_round}`);
    }

    const FL_SERVICE_URL = process.env.FL_SERVICE_URL || 'http://localhost:8000';
    let trainResult = null;
    try {
      const trainRes = await fetch(`${FL_SERVICE_URL}/fl/train-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          step_id,
          run_id,
          client_id,
          round: fl_round,
          model_version,
          algorithm,
          mu,
          local_epochs,
          lr,
          batch_size,
          seed: 42,
          dataset,
          num_clients,
          alpha,
          partition_index,
          distribution,
        }),
      });

      if (!trainRes.ok) {
        const errText = await trainRes.text();
        throw new Error(`fl-service train-sync HTTP ${trainRes.status}: ${errText}`);
      }
      const data = await trainRes.json();
      trainResult = data.result;
      console.log(`  → [FL] Client '${client_id}' trained: Loss=${trainResult.train_loss?.toFixed(4)}, Acc=${trainResult.train_acc?.toFixed(4)}, Samples=${trainResult.num_samples}`);
    } catch (err) {
      console.error(`  → [FL] Client '${client_id}' training failed:`, err.message);
      throw err;
    }

    console.log(`  → [FL] Completed round ${fl_round} training task on client '${client_id}'`);

    if (client_id) {
      const numSamples = trainResult ? trainResult.num_samples : 100;
      await db.query(`
        UPDATE fl_clients
         SET status = 'active',
             successful_task_count = successful_task_count + 1,
             total_rounds = total_rounds + 1,
             successful_rounds = successful_rounds + 1,
             consecutive_failures = 0,
             dataset_size = GREATEST(dataset_size, $2),
             last_heartbeat = now()
         WHERE client_id = $1`, [client_id, numSamples]);
    }
    return trainResult;
  },

  default: async (payload) => {
    console.log(`  → executing with payload:`, JSON.stringify(payload));
    await sleep(200);
  },
};

// Helper sleep function
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Heartbeat & Presence ───────────────────────────────────
function startWorkerPresence() {
  const key = `worker:presence:${WORKER_ID}`;
  const payload = {
    worker_id: WORKER_ID,
    host: os.hostname(),
    pid: process.pid,
    started_at: new Date().toISOString(),
    last_ping: Date.now(),
    queues: QUEUES,
    status: 'online',
  };

  const pingPresence = () => {
    payload.last_ping = Date.now();
    redisClient.set(key, JSON.stringify(payload), 'EX', PRESENCE_TTL)
      .catch((err) => console.error('[presence] refresh error:', err.message));
    redisClient.sadd('active_workers_set', WORKER_ID)
      .catch((err) => console.error('[presence] sadd error:', err.message));

    // Also update PostgreSQL workers table if present
    db.query(`
      INSERT INTO workers (worker_id, hostname, status, queues, last_seen_at, updated_at)
      VALUES ($1, $2, 'healthy', $3, now(), now())
      ON CONFLICT (worker_id) DO UPDATE SET
        last_seen_at = now(),
        updated_at = now(),
        status = 'healthy'
    `, [WORKER_ID, os.hostname(), QUEUES]).catch((err) => console.error('[presence] db error:', err.message));
  };

  pingPresence();
  presenceTimer = setInterval(pingPresence, PRESENCE_INTERVAL);
  console.log('[presence] worker registered');
}

// Map to keep heartbeat intervals per job
const jobHeartbeats = new Map();

function startHeartbeat(jobId, leaseToken, onLeaseLost) {
  const hbKey = `heartbeat:${WORKER_ID}:${jobId}`;
  const update = () => {
    redisClient.set(hbKey, Date.now().toString(), 'EX', HEARTBEAT_TTL)
      .catch((err) => console.error('[heartbeat] set error:', err.message));
    db.query(
      `UPDATE jobs
       SET last_heartbeat = now(), lease_expires_at = now() + interval '45 seconds'
       WHERE id = $1 AND status = 'running' AND lease_token = $2`,
      [jobId, leaseToken]
    ).then((res) => {
      if (res.rowCount === 0) {
        console.warn(`[heartbeat] lease lost for job ${jobId.slice(0, 8)}…`);
        if (onLeaseLost) onLeaseLost();
      }
    }).catch((err) => console.error('[heartbeat] db error:', err.message));
  };
  update();
  const interval = setInterval(update, HEARTBEAT_INTERVAL);
  jobHeartbeats.set(jobId, interval);
}

function stopHeartbeat(jobId) {
  const interval = jobHeartbeats.get(jobId);
  if (interval) {
    clearInterval(interval);
    jobHeartbeats.delete(jobId);
    const hbKey = `heartbeat:${WORKER_ID}:${jobId}`;
    redisClient.del(hbKey).catch((err) => console.error('[heartbeat] del error:', err.message));
  }
}

async function runScheduler() {
  try {
    const res = await db.query(
      `SELECT id, queue FROM jobs WHERE status = 'running' AND last_heartbeat < now() - interval '${STALE_THRESHOLD} seconds'`
    );
    for (const row of res.rows) {
      console.log(`[scheduler] requeue stale job ${row.id}`);
      await redisClient.lpush(`queue:${row.queue}`, row.id);
      await db.query(`UPDATE jobs SET status = 'pending', worker_id = NULL WHERE id = $1`, [row.id]);
    }
  } catch (err) {
    console.error('[scheduler] error:', err.message);
  }
}

async function processJob(jobId) {
  const leaseToken = require('crypto').randomUUID();
  const { rows: claimed } = await db.query(
    `UPDATE jobs
     SET status = 'running',
         worker_id = $1,
         lease_token = $2,
         lease_expires_at = now() + interval '45 seconds',
         last_heartbeat = now(),
         attempts = attempts + 1,
         updated_at = now()
     WHERE id = $3 AND status = 'pending'
     RETURNING *`,
    [WORKER_ID, leaseToken, jobId]
  );

  if (!claimed.length) {
    console.warn(`[worker] job ${jobId.slice(0, 8)}… skipped (not pending or already claimed)`);
    return;
  }
  const job = claimed[0];
  let leaseLost = false;

  startHeartbeat(jobId, leaseToken, () => {
    leaseLost = true;
    stopHeartbeat(jobId);
  });
  const payload = typeof job.payload === 'string' ? JSON.parse(job.payload) : (job.payload || {});
  const jobType = job.name || job.type || 'default';
  console.log(`[worker] job ${jobId.slice(0, 8)}… claimed (lease=${leaseToken.slice(0, 8)}, type=${jobType}, attempt=${job.attempts}/${job.max_attempts})`);

  try {
    const handler = handlers[jobType] || handlers[job.type] || handlers.default;
    const result = await handler(payload);

    stopHeartbeat(jobId);
    if (leaseLost) {
      console.warn(`[worker] job ${jobId.slice(0, 8)}… aborting commit: lease was lost during execution`);
      return;
    }

    // Merge execution results (like actual num_samples, train_loss, train_acc) into job payload
    let updatedPayload = payload;
    if (result && typeof result === 'object') {
      updatedPayload = { ...payload, ...result };
    }

    const doneRes = await db.query(
      `UPDATE jobs
       SET status = 'done', payload = $1, error = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = now()
       WHERE id = $2 AND status = 'running' AND lease_token = $3`,
      [JSON.stringify(updatedPayload), jobId, leaseToken]
    );
    if (doneRes.rowCount === 0) {
      console.warn(`[worker] job ${jobId.slice(0, 8)}… completion rejected (lease mismatch)`);
      return;
    }
    console.log(`[worker] job ${jobId.slice(0, 8)}… completed`);

    if (payload._workflow_id) {
      notifyWorkflow(payload._workflow_id, payload._step_id, true);
    }
  } catch (err) {
    stopHeartbeat(jobId);
    if (leaseLost) {
      console.warn(`[worker] job ${jobId.slice(0, 8)}… aborting failure update: lease was lost`);
      return;
    }
    console.error(`[worker] job ${jobId.slice(0, 8)}… failed:`, err.message);

    // FL Dynamic Client Replacement
    let replacementClient = null;
    if (jobType === 'fl_training' && payload.client_id) {
      try {
        await db.query(
          `UPDATE fl_clients
           SET status = 'unhealthy',
               failure_count = failure_count + 1,
               consecutive_failures = consecutive_failures + 1,
               last_heartbeat = now()
           WHERE client_id = $1`,
          [payload.client_id]
        );
        replacementClient = await findReplacementClient(payload.client_id);
      } catch (repErr) {
        console.error('[worker] Error finding replacement client:', repErr.message);
      }
    }

    if (replacementClient && job.attempts < job.max_attempts) {
      console.log(`[worker] 🔄 Dynamic Client Replacement: reassigning job ${jobId.slice(0, 8)}… from '${payload.client_id}' to '${replacementClient.client_id}'`);
      const newPayload = { ...payload, client_id: replacementClient.client_id };
      const repRes = await db.query(
        `UPDATE jobs
         SET payload = $1, status = 'pending', worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, error = $2, updated_at = now()
         WHERE id = $3 AND status = 'running' AND lease_token = $4`,
        [JSON.stringify(newPayload), `Client ${payload.client_id} failed; reassigned to ${replacementClient.client_id}`, jobId, leaseToken]
      );
      if (repRes.rowCount > 0) {
        await redisClient.lpush(`queue:${job.queue}`, jobId);
      }
    } else if (job.attempts >= job.max_attempts) {
      await db.query(
        `UPDATE jobs
         SET status = 'failed', lease_token = NULL, lease_expires_at = NULL, error = $1, updated_at = now()
         WHERE id = $2 AND status = 'running' AND lease_token = $3`,
        [err.message, jobId, leaseToken]
      );
      console.log(`[worker] job ${jobId.slice(0, 8)}… permanently failed after ${job.max_attempts} attempts`);
      if (payload._workflow_id) {
        notifyWorkflow(payload._workflow_id, payload._step_id, false, err.message);
      }
    } else {
      const backoffMs = Math.pow(2, job.attempts) * 1000;
      const runAt = new Date(Date.now() + backoffMs);
      await db.query(
        `UPDATE jobs
         SET status = 'pending', worker_id = NULL, lease_token = NULL, lease_expires_at = NULL, error = $1, run_at = $2, updated_at = now()
         WHERE id = $3 AND status = 'running' AND lease_token = $4`,
        [err.message, runAt, jobId, leaseToken]
      );
      console.log(`[worker] job ${jobId.slice(0, 8)}… scheduled for retry in ${backoffMs / 1000}s via outbox`);
    }
  }
}

// ── Workflow Step Callback ─────────────────────────────────
function notifyWorkflow(workflowId, stepId, success, error) {
  const body = JSON.stringify({ workflow_id: workflowId, step_id: stepId, success, error });
  const req = http.request({
    hostname: '127.0.0.1',
    port: parseInt(process.env.PORT || '3000', 10),
    path: '/internal/step-complete',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
  });
  req.on('error', (e) => console.error('[workflow] callback error:', e.message));
  req.write(body);
  req.end();
}

// ── Graceful Shutdown ──────────────────────────────────────
async function cleanupAndExit(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n[worker] received ${signal} — shutting down gracefully...`);

  if (presenceTimer) clearInterval(presenceTimer);
  if (schedulerTimer) clearInterval(schedulerTimer);

  try {
    const key = `worker:presence:${WORKER_ID}`;
    await redisClient.del(key);
    await redisClient.srem('active_workers_set', WORKER_ID);
    console.log('[worker] presence key and set registration cleaned up');
  } catch (e) {
    console.error('[worker] cleanup error:', e.message);
  }

  try {
    redisBlocking.disconnect();
    await redisClient.quit().catch(() => redisClient.disconnect());
    await db.end();
    console.log('[worker] database and redis connections closed');
  } catch (e) {
    console.error('[worker] connection close error:', e.message);
  }

  console.log('[worker] shutdown complete');
  process.exit(0);
}

process.on('SIGINT', () => cleanupAndExit('SIGINT'));
process.on('SIGTERM', () => cleanupAndExit('SIGTERM'));
process.on('message', (msg) => {
  if (msg === 'shutdown' || msg?.cmd === 'shutdown') cleanupAndExit('IPC_SHUTDOWN');
});
if (process.stdin && process.stdin.isTTY && typeof process.stdin.on === 'function') {
  process.stdin.on('data', (d) => {
    if (d.toString().trim() === 'shutdown') cleanupAndExit('STDIN_SHUTDOWN');
  });
}
process.on('uncaughtException', (err) => {
  console.error('[worker] uncaughtException:', err.message);
});
process.on('unhandledRejection', (reason) => {
  console.error('[worker] unhandledRejection:', reason?.message || reason);
});

// ── Main Loop ──────────────────────────────────────────────
async function run() {
  startWorkerPresence();

  schedulerTimer = setInterval(runScheduler, SCHEDULER_INTERVAL);
  console.log(`[scheduler] running every ${SCHEDULER_INTERVAL / 1000}s`);

  while (!isShuttingDown) {
    try {
      const result = await redisBlocking.brpop(...QUEUES, 0);
      if (!result || isShuttingDown) continue;
      const [_queueKey, jobId] = result;
      await processJob(jobId);
    } catch (err) {
      if (isShuttingDown) break;
      console.error('[worker] loop error:', err.message);
      await sleep(1000);
    }
  }
}

run();
