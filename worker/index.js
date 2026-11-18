require('dotenv').config();
const Redis = require('ioredis');
const http = require('http');
const { Pool } = require('pg');
const os = require('os');
const { findReplacementClient } = require('../api/flClient');

// ── Connections ────────────────────────────────────────────
const redisConfig = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  retryStrategy: (times) => Math.min(times * 200, 2000),
  maxRetriesPerRequest: null,
};

// 1. Dedicated non-blocking Redis connection for heartbeats, presence, and enqueuing
const redisClient = new Redis(redisConfig);
redisClient.on('connect', () => console.log('[worker:redisClient] connected'));
redisClient.on('error', (err) => console.error('[worker:redisClient] error:', err.message));

// 2. Dedicated blocking Redis connection solely for BRPOP
const redisBlocking = new Redis(redisConfig);
redisBlocking.on('connect', () => console.log('[worker:redisBlocking] connected'));
redisBlocking.on('error', (err) => console.error('[worker:redisBlocking] error:', err.message));

// 3. PostgreSQL connection pool
const db = new Pool({
  host: process.env.POSTGRES_HOST || 'localhost',
  port: parseInt(process.env.POSTGRES_PORT || '55432', 10),
  database: process.env.POSTGRES_DB || 'taskqueue',
  user: process.env.POSTGRES_USER || 'admin',
  password: process.env.POSTGRES_PASS || 'secret',
});
db.on('error', (err) => console.error('[worker:db] unexpected error:', err.message));

const WORKER_ID = `${os.hostname()}-${process.pid}`;
const QUEUES = ['queue:high', 'queue:default', 'queue:low'];
const HEARTBEAT_INTERVAL = 10_000; // ping every 10s
const HEARTBEAT_TTL = 35;          // Redis key expires after 35s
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
    const { client_id, fl_round, duration_ms = 500, should_fail = false } = payload;
    console.log(`  → [FL] Starting round ${fl_round} training task on client '${client_id}'`);

    if (client_id) {
      await db.query(
        `UPDATE fl_clients SET status = 'busy', last_heartbeat = now() WHERE client_id = $1`,
        [client_id]
      );
    }

    await sleep(duration_ms);

    if (should_fail) {
      throw new Error(`FL training simulated failure on client ${client_id} for round ${fl_round}`);
    }

    console.log(`  → [FL] Completed round ${fl_round} training task on client '${client_id}'`);

    if (client_id) {
      // On success: increment total_rounds + successful_rounds, reset consecutive_failures
      await db.query(
        `UPDATE fl_clients
         SET status                = 'active',
             successful_task_count = successful_task_count + 1,
             total_rounds          = total_rounds + 1,
             successful_rounds     = successful_rounds + 1,
             consecutive_failures  = 0,
             last_heartbeat        = now()
         WHERE client_id = $1`,
        [client_id]
      );
    }
  },

  default: async (payload) => {
    console.log(`  → executing with payload:`, JSON.stringify(payload));
    await sleep(200);
  },
};

// ── Heartbeat & Presence ───────────────────────────────────
// Worker Process Presence Heartbeat
// Registers presence in Redis every 5s so API and Dashboard know this worker is active.
// Uses dedicated redisClient so it is NEVER blocked by redisBlocking BRPOP.
const PRESENCE_TTL = 15;
const PRESENCE_INTERVAL = 5000;

function startWorkerPresence() {
  const key = `worker:presence:${WORKER_ID}`;
  const startTime = new Date().toISOString();

  const ping = async () => {
    if (isShuttingDown) return;
    try {
      const data = JSON.stringify({
        worker_id: WORKER_ID,
        host: os.hostname(),
        pid: process.pid,
        started_at: startTime,
        last_ping: new Date().toISOString(),
        queues: QUEUES,
        status: 'online',
      });
      await redisClient.setex(key, PRESENCE_TTL, data);
      await redisClient.sadd('active_workers_set', WORKER_ID);
    } catch (err) {
      console.error('[worker-presence] ping error:', err.message);
    }
  };

  ping();
  presenceTimer = setInterval(ping, PRESENCE_INTERVAL);
}

// While a job is running, ping Redis every 10s so the scheduler knows this worker is alive.
function startHeartbeat(jobId) {
  const key = `heartbeat:${WORKER_ID}:${jobId}`;
  const interval = setInterval(async () => {
    if (isShuttingDown) return;
    try {
      await redisClient.setex(key, HEARTBEAT_TTL, Date.now());
      await db.query(`UPDATE jobs SET last_heartbeat = now() WHERE id = $1`, [jobId]);
      console.log(`[heartbeat] ♥ ${jobId.slice(0, 8)}…`);
    } catch (err) {
      console.error('[heartbeat] error:', err.message);
    }
  }, HEARTBEAT_INTERVAL);
  return { key, interval };
}

function stopHeartbeat({ key, interval }) {
  clearInterval(interval);
  redisClient.del(key).catch(() => {});
}

// ── Crash Recovery Scheduler ───────────────────────────────
// Runs every 30s. Finds jobs stuck in 'running' with no heartbeat for over 30s and requeues them.
async function runScheduler() {
  if (isShuttingDown) return;
  try {
    const { rows } = await db.query(`
      SELECT id, queue, attempts, max_attempts
      FROM jobs
      WHERE status = 'running'
        AND last_heartbeat < now() - interval '${STALE_THRESHOLD} seconds'
    `);

    if (rows.length > 0) {
      console.log(`[scheduler] found ${rows.length} stale job(s) — requeuing`);
    }

    for (const job of rows) {
      if (job.attempts >= job.max_attempts) {
        await db.query(
          `UPDATE jobs SET status = 'failed', error = 'worker crashed — max attempts reached' WHERE id = $1`,
          [job.id]
        );
        console.log(`[scheduler] job ${job.id.slice(0, 8)}… permanently failed`);
      } else {
        await db.query(
          `UPDATE jobs SET status = 'pending', worker_id = NULL WHERE id = $1`,
          [job.id]
        );
        await redisClient.lpush(`queue:${job.queue}`, job.id);
        console.log(`[scheduler] ↩ requeued stale job ${job.id.slice(0, 8)}…`);
      }
    }
  } catch (err) {
    console.error('[scheduler] error:', err.message);
  }
}

// ── Process a Single Job ───────────────────────────────────
async function processJob(jobId) {
  const { rows } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
  const job = rows[0];

  if (!job) {
    console.warn(`[worker] job ${jobId} not found in DB — skipping`);
    return;
  }

  if (job.status === 'done') {
    console.log(`[worker] job ${jobId} already done — skipping`);
    return;
  }

  console.log(`[worker] picked up job ${jobId.slice(0, 8)}… (${job.name}) from ${job.queue}`);

  // Mark running + start heartbeat
  await db.query(
    `UPDATE jobs SET status = 'running', worker_id = $1,
     attempts = attempts + 1, last_heartbeat = now() WHERE id = $2`,
    [WORKER_ID, jobId]
  );

  const hb = startHeartbeat(jobId);
  const start = Date.now();

  try {
    const handler = handlers[job.name] || handlers.default;
    await handler(job.payload || {});

    stopHeartbeat(hb);
    const duration = Date.now() - start;

    // Duplicate Execution Protection
    const { rows: currentJobRows } = await db.query(`SELECT status, worker_id, payload FROM jobs WHERE id = $1`, [jobId]);
    const currentJob = currentJobRows[0];
    if (!currentJob || currentJob.status === 'done') {
      console.warn(`[worker] ⚠️ Duplicate execution detected: job ${jobId.slice(0, 8)}… already completed. Suppressing redundant completion.`);
      return;
    }
    const currentPayload = currentJob.payload || {};
    const originalPayload = job.payload || {};
    if (originalPayload.client_id && currentPayload.client_id && originalPayload.client_id !== currentPayload.client_id) {
      console.warn(`[worker] ⚠️ Job ${jobId.slice(0, 8)}… was reassigned from '${originalPayload.client_id}' to '${currentPayload.client_id}' while running. Suppressing stale result.`);
      return;
    }

    await db.query(`UPDATE jobs SET status = 'done', error = NULL WHERE id = $1`, [jobId]);
    console.log(`[worker] ✓ job ${jobId.slice(0, 8)}… done in ${duration}ms`);

    // Notify workflow engine if this is a workflow step
    if (originalPayload._workflow_id) {
      notifyWorkflow(originalPayload._workflow_id, originalPayload._step_id, true, null);
    }

  } catch (err) {
    stopHeartbeat(hb);
    const duration = Date.now() - start;
    console.error(`[worker] ✗ job ${jobId.slice(0, 8)}… failed after ${duration}ms:`, err.message);

    const payload = job.payload || {};
    let replacementClient = null;

    if (payload.client_id) {
      // On failure: increment total_rounds, failure_count, consecutive_failures.
      // If consecutive_failures reaches 3, put client into cooldown (2 rounds).
      await db.query(
        `UPDATE fl_clients
         SET failure_count        = failure_count + 1,
             total_rounds         = total_rounds + 1,
             consecutive_failures = CASE WHEN consecutive_failures + 1 >= 3 THEN 0 ELSE consecutive_failures + 1 END,
             cooldown_rounds_left = CASE WHEN consecutive_failures + 1 >= 3 THEN 2 ELSE cooldown_rounds_left END,
             last_heartbeat       = now()
         WHERE client_id = $1`,
        [payload.client_id]
      );

      // Attempt dynamic client replacement for FL training tasks
      if (job.name === 'fl_training') {
        try {
          replacementClient = await findReplacementClient(payload.client_id);
        } catch (repErr) {
          console.error('[worker] Error finding replacement client:', repErr.message);
        }
      }
    }

    if (replacementClient && job.attempts < job.max_attempts) {
      console.log(`[worker] 🔄 Dynamic Client Replacement: reassigning job ${jobId.slice(0, 8)}… from '${payload.client_id}' to '${replacementClient.client_id}'`);
      const newPayload = { ...payload, client_id: replacementClient.client_id };
      await db.query(
        `UPDATE jobs SET payload = $1, status = 'pending', worker_id = NULL, error = $2 WHERE id = $3`,
        [JSON.stringify(newPayload), `Client ${payload.client_id} failed; reassigned to ${replacementClient.client_id}`, jobId]
      );
      // Re-enqueue for replacement client execution
      await redisClient.lpush(`queue:${job.queue}`, jobId);
    } else if (job.attempts >= job.max_attempts) {
      await db.query(
        `UPDATE jobs SET status = 'failed', error = $1 WHERE id = $2`,
        [err.message, jobId]
      );
      console.log(`[worker] job ${jobId.slice(0, 8)}… permanently failed after ${job.max_attempts} attempts`);
      if (payload._workflow_id) notifyWorkflow(payload._workflow_id, payload._step_id, false, err.message);
    } else {
      const backoffMs = Math.pow(2, job.attempts) * 1000;
      const runAt = new Date(Date.now() + backoffMs);
      await db.query(
        `UPDATE jobs SET status = 'retrying', error = $1, run_at = $2 WHERE id = $3`,
        [err.message, runAt, jobId]
      );
      console.log(`[worker] job ${jobId.slice(0, 8)}… retrying in ${backoffMs / 1000}s`);
      setTimeout(async () => {
        if (!isShuttingDown) {
          await redisClient.lpush(`queue:${job.queue}`, jobId);
          await db.query(`UPDATE jobs SET status = 'pending' WHERE id = $1`, [jobId]);
        }
      }, backoffMs);
    }
  }
}

// ── Workflow Step Callback ─────────────────────────────────
function notifyWorkflow(workflowId, stepId, success, error) {
  const body = JSON.stringify({ workflow_id: workflowId, step_id: stepId, success, error });
  const req = http.request({
    hostname: 'localhost',
    port: parseInt(process.env.PORT || '3000', 10),
    path: '/internal/step-complete',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
  });
  req.on('error', (e) => console.error('[workflow] callback error:', e.message));
  req.write(body);
  req.end();
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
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
if (process.stdin && typeof process.stdin.on === 'function') {
  process.stdin.on('data', (d) => {
    if (d.toString().trim() === 'shutdown') cleanupAndExit('STDIN_SHUTDOWN');
  });
}

// ── Main Loop ──────────────────────────────────────────────
async function run() {
  // Start presence heartbeat
  startWorkerPresence();

  // Start the crash recovery scheduler
  schedulerTimer = setInterval(runScheduler, SCHEDULER_INTERVAL);
  console.log(`[scheduler] running every ${SCHEDULER_INTERVAL / 1000}s`);

  while (!isShuttingDown) {
    try {
      // redisBlocking is used SOLELY for BRPOP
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
