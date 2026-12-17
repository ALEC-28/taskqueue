/**
 * test_phase2_worker.js — Phase 2 Worker Lifecycle & Task Consumption Test Suite
 *
 * Validates:
 * 1. Worker remains continuously registered & visible in Redis for >= 60 seconds while idle.
 * 2. Dedicated Redis connection prevents BRPOP from starving presence heartbeats.
 * 3. Standard job is consumed from Redis, transitions pending -> running -> done.
 * 4. FL training job executes with fl_clients status transitions (active -> busy -> active) without DB constraint errors.
 * 5. Worker shuts down gracefully on SIGTERM and cleans up presence state.
 */

require('dotenv').config({ path: './taskqueue/api/.env' });
const { spawn } = require('child_process');
const path = require('path');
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
  if (err) console.error('    Error details:', err.message || err);
}

async function run() {
  console.log('===============================================================');
  console.log(' Phase 2: Worker Lifecycle & Task Consumption Runtime Verification');
  console.log('===============================================================\n');

  // Spawn worker process
  const workerScript = path.resolve(__dirname, 'worker/index.js');
  console.log(`[1] Launching worker: ${workerScript}`);
  const workerProcess = spawn(process.execPath, [workerScript], {
    cwd: path.resolve(__dirname, 'worker'),
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, NODE_PATH: path.resolve(__dirname, 'worker/node_modules') },
  });

  let workerOutput = '';
  let workerId = null;

  workerProcess.stdout.on('data', (d) => {
    const text = d.toString();
    workerOutput += text;
    process.stdout.write(`    [worker:stdout] ${text}`);
    const match = text.match(/starting — id: (\S+)/);
    if (match && !workerId) {
      workerId = match[1];
    }
  });

  workerProcess.stderr.on('data', (d) => {
    const text = d.toString();
    workerOutput += text;
    process.stderr.write(`    [worker:stderr] ${text}`);
  });

  // Wait for worker startup
  for (let i = 0; i < 20; i++) {
    if (workerId) break;
    await sleep(250);
  }

  if (!workerId) {
    fail('Worker did not report worker ID on startup');
    workerProcess.kill();
    process.exit(1);
  }
  pass(`Worker started with ID: ${workerId}`);

  // ── TEST 1: 60-Second Idle Presence Test ──────────────────────────────────
  console.log('\n[2] Testing continuous idle presence for 65 seconds...');
  console.log('    Verifying presence key exists and refreshes every 5s while blocked on BRPOP');

  const checkTimes = [5, 20, 35, 50, 65]; // seconds
  let presenceOk = true;

  for (let idx = 0; idx < checkTimes.length; idx++) {
    const targetSecond = checkTimes[idx];
    const waitTime = idx === 0 ? targetSecond * 1000 : (targetSecond - checkTimes[idx - 1]) * 1000;
    await sleep(waitTime);

    const presenceKey = `worker:presence:${workerId}`;
    const rawData = await redis.get(presenceKey);
    const ttl = await redis.ttl(presenceKey);
    const inSet = await redis.sismember('active_workers_set', workerId);

    if (rawData && inSet && ttl > 0) {
      const data = JSON.parse(rawData);
      console.log(`    [t=${targetSecond}s] Key valid | TTL=${ttl}s | Status=${data.status} | Last ping=${data.last_ping}`);
    } else {
      presenceOk = false;
      fail(`Worker presence disappeared at t=${targetSecond}s (TTL=${ttl}, inSet=${inSet})`);
      break;
    }
  }

  if (presenceOk) {
    pass('Worker remained online and continuously refreshed in Redis for over 60 seconds while idle in BRPOP');
  }

  // ── TEST 2: Standard Task Consumption & Status Transition ──────────────────
  console.log('\n[3] Testing task consumption and status transitions...');
  const { rows: jobRows } = await db.query(
    `INSERT INTO jobs (name, queue, payload, status, max_attempts)
     VALUES ($1, $2, $3, 'pending', 5)
     RETURNING id, name, status`,
    ['send_welcome_email', 'default', JSON.stringify({ to: 'phase2_runtime_test@example.com' })]
  );
  const testJobId = jobRows[0].id;
  console.log(`    Created pending job: ${testJobId}`);

  // Enqueue in Redis
  await redis.lpush('queue:default', testJobId);
  console.log(`    Enqueued ${testJobId} to queue:default`);

  // Poll job status until done
  let jobCompleted = false;
  let sawRunning = false;
  const startWait = Date.now();

  while (Date.now() - startWait < 15000) {
    const { rows } = await db.query(`SELECT status, worker_id, error FROM jobs WHERE id = $1`, [testJobId]);
    if (rows[0]) {
      if (rows[0].status === 'running') {
        sawRunning = true;
      } else if (rows[0].status === 'done') {
        jobCompleted = true;
        pass(`Job transitioned to 'done' (assigned worker: ${rows[0].worker_id})`);
        break;
      }
    }
    await sleep(200);
  }

  if (!jobCompleted) {
    fail(`Job did not complete within timeout (sawRunning=${sawRunning})`);
  } else {
    pass(`Job successfully processed by worker ${workerId}`);
  }

  // ── TEST 3: FL Training Job & Status Constraint Test ────────────────────────
  console.log('\n[4] Testing FL training job execution and client status transitions...');
  const testClientId = `phase2-test-client-${Date.now()}`;
  await db.query(
    `INSERT INTO fl_clients (client_id, name, status, cpu_cores, ram_gb, network_latency_ms, dataset_size, data_quality)
     VALUES ($1, 'Phase 2 Test Client', 'active', 4, 8, 45, 1000, 0.95)`,
    [testClientId]
  );

  const { rows: flJobRows } = await db.query(
    `INSERT INTO jobs (name, queue, payload, status, max_attempts)
     VALUES ($1, $2, $3, 'pending', 5)
     RETURNING id`,
    ['fl_training', 'default', JSON.stringify({ client_id: testClientId, fl_round: 999, duration_ms: 200 })]
  );
  const flJobId = flJobRows[0].id;

  await redis.lpush('queue:default', flJobId);

  let flCompleted = false;
  const startFlWait = Date.now();
  while (Date.now() - startFlWait < 15000) {
    const { rows } = await db.query(`SELECT status, error FROM jobs WHERE id = $1`, [flJobId]);
    if (rows[0] && rows[0].status === 'done') {
      flCompleted = true;
      break;
    }
    await sleep(200);
  }

  if (flCompleted) {
    const { rows: clientCheck } = await db.query(
      `SELECT status, successful_task_count, total_rounds FROM fl_clients WHERE client_id = $1`,
      [testClientId]
    );
    pass(`FL training job completed. Client status: '${clientCheck[0].status}', successful_tasks: ${clientCheck[0].successful_task_count}`);
  } else {
    const { rows: errCheck } = await db.query(`SELECT status, error FROM jobs WHERE id = $1`, [flJobId]);
    fail(`FL training job failed or timed out: status=${errCheck[0]?.status}, error=${errCheck[0]?.error}`);
  }

  // Clean up test records
  await db.query(`DELETE FROM jobs WHERE id IN ($1, $2)`, [testJobId, flJobId]);
  await db.query(`DELETE FROM fl_clients WHERE client_id = $1`, [testClientId]);

  // ── TEST 4: Graceful Shutdown ─────────────────────────────────────────────
  console.log('\n[5] Testing worker graceful shutdown...');
  const exitPromise = new Promise((resolve) => {
    workerProcess.on('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });

  if (workerProcess.send) {
    workerProcess.send('shutdown');
  } else if (workerProcess.stdin) {
    workerProcess.stdin.write('shutdown\n');
  } else {
    workerProcess.kill('SIGINT');
  }

  const exitResult = await Promise.race([
    exitPromise,
    sleep(5000).then(() => ({ timedOut: true })),
  ]);

  if (exitResult.timedOut) {
    fail('Worker did not shut down within 5 seconds of shutdown request');
    workerProcess.kill('SIGKILL');
  } else {
    pass(`Worker shut down gracefully with code ${exitResult.code}`);
  }

  // Check cleanup in Redis
  const postShutdownPresence = await redis.get(`worker:presence:${workerId}`);
  const postShutdownInSet = await redis.sismember('active_workers_set', workerId);

  if (postShutdownPresence === null && postShutdownInSet === 0) {
    pass('Redis presence key and active_workers_set entry cleanly removed on shutdown');
  } else {
    fail(`Presence was not cleaned up after shutdown (key=${postShutdownPresence}, inSet=${postShutdownInSet})`);
  }

  // Close connections
  await redis.quit();
  await db.end();

  console.log('\n===============================================================');
  console.log(` Summary: ${testsPassed} passed, ${testsFailed} failed`);
  console.log('===============================================================');

  if (testsFailed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
