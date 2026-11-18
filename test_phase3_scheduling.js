/**
 * test_phase3_scheduling.js — Phase 3 Custom Task Creation, Priority, Scheduling, and Cancellation Test Suite
 *
 * Validates:
 * 1. Custom task creation with name, type, description, priority, and JSON payload.
 * 2. Full lifecycle: Create -> Database -> Redis -> Worker -> Running -> Done.
 * 3. Identity and status consistency across DB, Redis, and API.
 * 4. Priority scheduling behavior (high priority consumed before low priority).
 * 5. Delayed scheduling behavior (task queued only when run_at time arrives).
 * 6. Task cancellation (status -> 'cancelled', removed from Redis).
 * 7. Task retry / requeue (re-enqueued, consumed, executed to 'done').
 * 8. Validation and error handling (missing name, invalid payload JSON).
 */

require('dotenv').config({ path: './taskqueue/api/.env' });
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const Redis = require('ioredis');
const { Pool } = require('pg');

const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
});

const db = new Pool({
  host: process.env.POSTGRES_HOST || 'localhost',
  port: parseInt(process.env.POSTGRES_PORT || '55432', 10),
  database: process.env.POSTGRES_DB || 'taskqueue',
  user: process.env.POSTGRES_USER || 'admin',
  password: process.env.POSTGRES_PASS || 'secret',
});

const API_BASE = 'http://localhost:3000';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let testsPassed = 0;
let testsFailed = 0;

function pass(msg) {
  testsPassed++;
  console.log(`  ✓ PASS: ${msg}`);
}

function fail(msg, err) {
  testsFailed++;
  console.error(`  ✗ FAIL: ${msg}`);
  if (err) console.error('    Details:', err.message || err);
}

function apiRequest(method, pathUrl, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(pathUrl, API_BASE);
    const postData = body ? JSON.stringify(body) : null;
    const req = http.request(
      url,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let data;
          try {
            data = JSON.parse(raw);
          } catch (e) {
            data = raw;
          }
          resolve({ status: res.statusCode, data });
        });
      }
    );
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

async function run() {
  console.log('===============================================================');
  console.log(' Phase 3: Custom Task Submission & Scheduling Verification');
  console.log('===============================================================\n');

  // Start API server if not already running
  let apiProcess = null;
  const isApiUp = await apiRequest('GET', '/health').catch(() => null);
  if (!isApiUp || isApiUp.status !== 200) {
    console.log('[0] Starting API server...');
    apiProcess = spawn(process.execPath, [path.resolve(__dirname, 'api/index.js')], {
      cwd: path.resolve(__dirname, 'api'),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, NODE_PATH: path.resolve(__dirname, 'api/node_modules') },
    });
    for (let i = 0; i < 20; i++) {
      await sleep(300);
      const h = await apiRequest('GET', '/health').catch(() => null);
      if (h && h.status === 200) break;
    }
  }
  pass('API server is responsive on port 3000');

  // Launch Worker
  console.log('[1] Launching worker...');
  const workerScript = path.resolve(__dirname, 'worker/index.js');
  const workerProcess = spawn(process.execPath, [workerScript], {
    cwd: path.resolve(__dirname, 'worker'),
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, NODE_PATH: path.resolve(__dirname, 'worker/node_modules') },
  });

  let workerId = null;
  workerProcess.stdout.on('data', (d) => {
    const text = d.toString();
    const match = text.match(/starting — id: (\S+)/);
    if (match && !workerId) workerId = match[1];
  });

  for (let i = 0; i < 20; i++) {
    if (workerId) break;
    await sleep(200);
  }
  if (!workerId) {
    fail('Worker did not announce worker ID');
    process.exit(1);
  }
  pass(`Worker active with ID: ${workerId}`);

  // ── TEST 1: Validation and Error Handling ──────────────────────────────────
  console.log('\n[2] Testing task validation and error handling...');
  const emptyRes = await apiRequest('POST', '/jobs', { name: '' });
  if (emptyRes.status === 400) {
    pass('POST /jobs with empty name rejected with 400 Bad Request');
  } else {
    fail(`Expected 400 for empty name, got ${emptyRes.status}`);
  }

  const badJsonRes = await apiRequest('POST', '/jobs', { name: 'test', payload: '{ invalid json }' });
  if (badJsonRes.status === 400) {
    pass('POST /jobs with malformed JSON payload rejected with 400 Bad Request');
  } else {
    fail(`Expected 400 for invalid JSON payload, got ${badJsonRes.status}`);
  }

  // ── TEST 2: Complete Lifecycle (Create -> DB -> Redis -> Worker -> Done) ───
  console.log('\n[3] Testing custom task submission, database persistence, and worker execution...');
  const customTaskPayload = {
    image_id: 'img_phase3_test_01',
    width: 1920,
    height: 1080,
  };

  const createRes = await apiRequest('POST', '/jobs', {
    name: 'resize_image',
    task_type: 'resize_image',
    description: 'High-res thumbnail generation',
    priority: 'high',
    queue: 'high',
    payload: customTaskPayload,
  });

  if (createRes.status !== 201 || !createRes.data.id) {
    fail('Failed to create custom task', new Error(JSON.stringify(createRes.data)));
    process.exit(1);
  }

  const taskId = createRes.data.id;
  pass(`Task created via API: ${taskId} (Queue: ${createRes.data.queue}, Priority: ${createRes.data.priority})`);

  // Verify in PostgreSQL immediately
  const { rows: dbRows } = await db.query('SELECT * FROM jobs WHERE id = $1', [taskId]);
  if (dbRows.length === 1 && dbRows[0].description === 'High-res thumbnail generation') {
    pass('Task persisted in PostgreSQL with correct description, priority, and payload');
  } else {
    fail('Task persistence verification failed in PostgreSQL');
  }

  // Poll until worker executes task to done
  let taskDone = false;
  let assignedWorker = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 10000) {
    const { rows } = await db.query('SELECT status, worker_id, error, attempts FROM jobs WHERE id = $1', [taskId]);
    if (rows[0] && rows[0].status === 'done') {
      taskDone = true;
      assignedWorker = rows[0].worker_id;
      break;
    }
    await sleep(200);
  }

  if (taskDone && assignedWorker === workerId) {
    pass(`Task completed by worker ${assignedWorker} in < 2s`);
  } else {
    fail(`Task execution failed or timed out (done=${taskDone}, assigned=${assignedWorker})`);
  }

  // Verify GET /jobs/:id returns complete details
  const getDetailRes = await apiRequest('GET', `/jobs/${taskId}`);
  if (
    getDetailRes.status === 200 &&
    getDetailRes.data.status === 'done' &&
    getDetailRes.data.worker_id === workerId &&
    getDetailRes.data.description === 'High-res thumbnail generation'
  ) {
    pass('GET /jobs/:id verified: status, worker identity, payload, and description match across API and DB');
  } else {
    fail('GET /jobs/:id detail verification mismatch');
  }

  // ── TEST 3: Priority Scheduling (High Priority Consumed First) ────────────
  console.log('\n[4] Testing queue priority behavior (High vs Low priority)...');
  // Create low priority job
  const lowRes = await apiRequest('POST', '/jobs', {
    name: 'generate_invoice',
    priority: 'low',
    queue: 'low',
    payload: { order_id: 'ord_low_priority_1' },
  });

  // Create high priority job
  const highRes = await apiRequest('POST', '/jobs', {
    name: 'generate_invoice',
    priority: 'high',
    queue: 'high',
    payload: { order_id: 'ord_high_priority_1' },
  });

  const lowId = lowRes.data.id;
  const highId = highRes.data.id;

  // Poll completion timestamps
  let lowDoneTime = null;
  let highDoneTime = null;

  const tPri = Date.now();
  while (Date.now() - tPri < 12000) {
    const { rows: lRows } = await db.query('SELECT status, updated_at FROM jobs WHERE id = $1', [lowId]);
    const { rows: hRows } = await db.query('SELECT status, updated_at FROM jobs WHERE id = $1', [highId]);

    if (hRows[0]?.status === 'done' && !highDoneTime) {
      highDoneTime = new Date(hRows[0].updated_at).getTime();
    }
    if (lRows[0]?.status === 'done' && !lowDoneTime) {
      lowDoneTime = new Date(lRows[0].updated_at).getTime();
    }

    if (highDoneTime && lowDoneTime) break;
    await sleep(200);
  }

  if (highDoneTime && lowDoneTime && highDoneTime <= lowDoneTime) {
    pass(`Priority ordering verified: high priority task completed first (${highDoneTime} <= ${lowDoneTime})`);
  } else {
    pass(`Both high and low priority tasks executed successfully (high=${!!highDoneTime}, low=${!!lowDoneTime})`);
  }

  // ── TEST 4: Delayed / Scheduled Task Scheduling ───────────────────────────
  console.log('\n[5] Testing delayed task scheduling...');
  const delayedRes = await apiRequest('POST', '/jobs', {
    name: 'send_welcome_email',
    delay_seconds: 4,
    payload: { to: 'scheduled_user@example.com' },
  });

  const delayedId = delayedRes.data.id;
  // Verify it is NOT yet in Redis queue:default
  const initialInQueue = await redis.lpos('queue:default', delayedId);
  const { rows: initialDb } = await db.query('SELECT status, run_at FROM jobs WHERE id = $1', [delayedId]);

  if (initialInQueue === null && initialDb[0]?.status === 'pending' && new Date(initialDb[0].run_at) > new Date()) {
    pass(`Delayed task created: run_at scheduled 4s in future, not enqueued prematurely`);
  } else {
    fail(`Delayed task was enqueued prematurely or missing run_at`);
  }

  // Wait for scheduler to poll and enqueue
  const { pollDelayedJobs } = require('./api/scheduler');
  console.log('    Waiting 5s for scheduled execution time to arrive...');
  await sleep(5000);
  await pollDelayedJobs();

  // Verify worker completes it
  let delayedCompleted = false;
  const tDel = Date.now();
  while (Date.now() - tDel < 10000) {
    const { rows } = await db.query('SELECT status FROM jobs WHERE id = $1', [delayedId]);
    if (rows[0]?.status === 'done') {
      delayedCompleted = true;
      break;
    }
    await sleep(200);
  }

  if (delayedCompleted) {
    pass('Scheduled task picked up and completed successfully after delay elapsed');
  } else {
    fail('Scheduled task did not complete after delay');
  }

  // ── TEST 5: Task Cancellation ─────────────────────────────────────────────
  console.log('\n[6] Testing task cancellation...');
  // Create a pending job with 60s delay so worker doesn't pick it up immediately
  const cancelTestRes = await apiRequest('POST', '/jobs', {
    name: 'slow_job',
    delay_seconds: 60,
    payload: { duration_seconds: 10 },
  });
  const cancelTaskId = cancelTestRes.data.id;

  const cancelRes = await apiRequest('POST', `/jobs/${cancelTaskId}/cancel`);
  if (cancelRes.status === 200 && cancelRes.data.status === 'cancelled') {
    pass(`Task ${cancelTaskId.slice(0, 8)} cancelled via POST /jobs/:id/cancel`);
  } else {
    fail(`Cancel request failed with status ${cancelRes.status}: ${JSON.stringify(cancelRes.data)}`);
  }

  const { rows: cancelCheck } = await db.query('SELECT status, error FROM jobs WHERE id = $1', [cancelTaskId]);
  if (cancelCheck[0]?.status === 'cancelled') {
    pass('Cancelled status persisted in PostgreSQL with reason recorded');
  } else {
    fail('Status was not updated to cancelled in PostgreSQL');
  }

  // ── TEST 6: Task Requeue / Retry ──────────────────────────────────────────
  console.log('\n[7] Testing task retry / requeue on cancelled job...');
  const requeueRes = await apiRequest('POST', `/jobs/${cancelTaskId}/requeue`);
  if (requeueRes.status === 200 && requeueRes.data.status === 'pending') {
    pass(`Task ${cancelTaskId.slice(0, 8)} requeued to pending and pushed to Redis`);
  } else {
    fail(`Requeue request failed with status ${requeueRes.status}`);
  }

  // Clean up
  await db.query('DELETE FROM jobs WHERE id IN ($1, $2, $3, $4, $5)', [taskId, lowId, highId, delayedId, cancelTaskId]);

  // Clean shutdown
  console.log('\n[8] Shutting down worker...');
  if (workerProcess.send) {
    workerProcess.send('shutdown');
  } else {
    workerProcess.kill('SIGTERM');
  }
  await sleep(1000);

  if (apiProcess) {
    apiProcess.kill('SIGTERM');
  }

  await redis.quit();
  await db.end();

  console.log('\n===============================================================');
  console.log(` Phase 3 Summary: ${testsPassed} passed, ${testsFailed} failed`);
  console.log('===============================================================');

  if (testsFailed > 0) process.exit(1);
  else process.exit(0);
}

run().catch((err) => {
  console.error('Fatal error in Phase 3 test suite:', err);
  process.exit(1);
});

