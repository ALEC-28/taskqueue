require('dotenv').config();
const { startScheduler } = require('./scheduler');
const { startWebSocketServer, broadcastJobUpdate } = require('./ws');
const express = require('express');
const cors = require('cors');
const { query } = require('./db');
const { enqueue, redis } = require('./queue'); const app = express();
app.use(cors());
app.use(express.json());

app.post('/jobs', async (req, res) => {
  const {
    name,
    task_type,
    description = '',
    priority = 'default',
    max_attempts = 5,
  } = req.body;

  let queue = req.body.queue;
  if (!queue) {
    if (priority === 'high') queue = 'high';
    else if (priority === 'low') queue = 'low';
    else queue = 'default';
  }

  // Validate queue
  if (!['high', 'default', 'low'].includes(queue)) {
    queue = 'default';
  }

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Task name is required' });
  }

  // Parse and validate payload
  let payload = req.body.payload || {};
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch (e) {
      return res.status(400).json({ error: 'Payload must be valid JSON: ' + e.message });
    }
  } else if (typeof payload !== 'object' || payload === null) {
    return res.status(400).json({ error: 'Payload must be a valid JSON object' });
  }

  if (task_type) payload.task_type = task_type;
  if (description) payload.description = description;

  let delay_seconds = 0;
  if (req.body.scheduled_at) {
    const scheduledTime = new Date(req.body.scheduled_at).getTime();
    if (isNaN(scheduledTime)) {
      return res.status(400).json({ error: 'Invalid scheduled_at date format' });
    }
    delay_seconds = Math.max(0, Math.ceil((scheduledTime - Date.now()) / 1000));
    payload.scheduled_at = new Date(scheduledTime).toISOString();
  } else if (req.body.delay_seconds !== undefined) {
    delay_seconds = Math.max(0, parseInt(req.body.delay_seconds, 10) || 0);
    if (delay_seconds > 0) {
      payload.scheduled_at = new Date(Date.now() + delay_seconds * 1000).toISOString();
    }
  }

  const count = Math.min(Math.max(parseInt(req.body.count || 1, 10), 1), 100);

  try {
    const createdJobs = [];
    for (let i = 0; i < count; i++) {
      const [job] = await query(
        `INSERT INTO jobs (name, queue, payload, max_attempts, description, priority, run_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::int > 0 THEN now() + ($7 || ' seconds')::interval ELSE now() END)
         RETURNING id, name, queue, status, created_at, run_at, description, priority, payload, attempts, max_attempts, worker_id, error, updated_at`,
        [name.trim(), queue, JSON.stringify(payload), max_attempts, description, priority, delay_seconds]
      );
      if (delay_seconds === 0) {
        await enqueue(queue, job.id);
      } else {
        console.log(`[api] delayed job ${job.id} scheduled in ${delay_seconds}s`);
      }
      broadcastJobUpdate(job);
      createdJobs.push(job);
    }

    console.log(`[api] job(s) created: ${createdJobs.length} x ${name} in ${queue}`);
    if (count > 1) {
      return res.status(201).json({ ok: true, count: createdJobs.length, jobs: createdJobs });
    }
    res.status(201).json(createdJobs[0]);
  } catch (err) {
    console.error('[api] POST /jobs error:', err.message);
    res.status(500).json({ error: 'failed to create job: ' + err.message });
  }
});

app.post('/jobs/bulk', async (req, res) => {
  const { name, queue = 'default', payload = {}, max_attempts = 5 } = req.body;
  const count = Math.min(Math.max(parseInt(req.body.count || 1, 10), 1), 100);
  const delay_seconds = parseInt(req.body.delay_seconds || 0, 10);

  if (!name) {
    return res.status(400).json({ error: 'name is required' });
  }

  try {
    const createdJobs = [];
    for (let i = 0; i < count; i++) {
      const [job] = await query(
        `INSERT INTO jobs (name, queue, payload, max_attempts, run_at)
         VALUES ($1, $2, $3, $4, now() + ($5 || ' seconds')::interval)
         RETURNING id, name, queue, status, created_at, run_at, description, priority, payload, attempts, max_attempts, worker_id, error, updated_at`,
        [name, queue, JSON.stringify(payload), max_attempts, delay_seconds]
      );
      if (delay_seconds === 0) await enqueue(queue, job.id);
      broadcastJobUpdate(job);
      createdJobs.push(job);
    }

    console.log(`[api] bulk jobs created: ${count} x ${name} in ${queue}`);
    res.status(201).json({ ok: true, count: createdJobs.length, jobs: createdJobs });
  } catch (err) {
    console.error('[api] POST /jobs/bulk error:', err.message);
    res.status(500).json({ error: 'failed to bulk create jobs' });
  }
});

app.get('/jobs/:id', async (req, res) => {
  try {
    const [job] = await query(
      `SELECT id, name, queue, status, attempts, max_attempts,
              error, worker_id, payload, description, priority, run_at, created_at, updated_at
       FROM jobs WHERE id = $1`,
      [req.params.id]
    );

    if (!job) return res.status(404).json({ error: 'job not found' });
    res.json(job);
  } catch (err) {
    console.error('[api] GET /jobs/:id error:', err.message);
    res.status(500).json({ error: 'failed to fetch job' });
  }
});

app.get('/jobs', async (req, res) => {
  try {
    const { status, queue, limit = 200 } = req.query;
    let sql = `SELECT id, name, queue, status, attempts, max_attempts, worker_id, error, description, priority, payload, run_at, created_at, updated_at
               FROM jobs WHERE 1=1`;
    const params = [];

    if (status) { params.push(status); sql += ` AND status = $${params.length}`; }
    if (queue) { params.push(queue); sql += ` AND queue  = $${params.length}`; }

    params.push(parseInt(limit, 10));
    sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;

    const jobs = await query(sql, params);
    res.json(jobs);
  } catch (err) {
    console.error('[api] GET /jobs error:', err.message);
    res.status(500).json({ error: 'failed to list jobs' });
  }
});

app.post('/jobs/:id/cancel', async (req, res) => {
  try {
    const { id } = req.params;
    const [job] = await query(
      `UPDATE jobs
       SET status = 'cancelled', error = 'Cancelled by user', updated_at = now()
       WHERE id = $1 AND status IN ('pending', 'retrying')
       RETURNING *`,
      [id]
    );
    if (!job) {
      const [existing] = await query('SELECT * FROM jobs WHERE id = $1', [id]);
      if (!existing) return res.status(404).json({ error: 'job not found' });
      return res.status(400).json({ error: `Cannot cancel job with status '${existing.status}'` });
    }
    await redis.lrem(`queue:${job.queue}`, 0, job.id);
    broadcastJobUpdate(job);
    console.log(`[api] job ${job.id} cancelled`);
    res.json(job);
  } catch (err) {
    console.error('[api] POST /jobs/:id/cancel error:', err.message);
    res.status(500).json({ error: 'failed to cancel job' });
  }
});

app.get('/health', async (_, res) => {
  const health = {
    api: true,
    postgresql: false,
    redis: false,
    workers: false,
    websocket: true, // running alongside express
    scheduler: true, // started on boot
    ts: new Date()
  };

  try {
    await query('SELECT 1');
    health.postgresql = true;
  } catch (e) {
    console.error('[health] postgresql failed:', e.message);
  }

  try {
    await redis.ping();
    health.redis = true;
  } catch (e) {
    console.error('[health] redis failed:', e.message);
  }

  try {
    const keys = await redis.keys('worker:presence:*');
    health.workers = keys.length > 0;
    if (!health.workers) {
      const [workerCount] = await query(
        `SELECT count(DISTINCT worker_id) as count FROM jobs
         WHERE worker_id IS NOT NULL AND updated_at > now() - interval '2 minutes'`
      );
      health.workers = parseInt(workerCount.count) > 0;
    }
  } catch (e) {
    console.error('[health] workers check failed:', e.message);
  }

  res.json({
    status: Object.values(health).every(v => v === true || v instanceof Date) ? 'ok' : 'degraded',
    ...health
  });
});
app.get('/workers', async (req, res) => {
  try {
    const keys = await redis.keys('worker:presence:*');
    const onlineWorkers = [];
    for (const key of keys) {
      const raw = await redis.get(key);
      if (raw) {
        try { onlineWorkers.push(JSON.parse(raw)); } catch (e) {}
      }
    }

    const history = await query(
      `SELECT DISTINCT ON (worker_id) worker_id, id as current_job_id, updated_at as last_heartbeat
       FROM jobs
       WHERE worker_id IS NOT NULL
       ORDER BY worker_id, updated_at DESC`
    );

    res.json({
      online_count: onlineWorkers.length,
      online_workers: onlineWorkers,
      history: history
    });
  } catch (err) {
    console.error('[api] GET /workers error:', err.message);
    res.status(500).json({ error: 'failed to fetch workers' });
  }
});

const { registerClient, getClients, updateHeartbeat } = require('./flClient');

// ── Mount FL Client Registry router BEFORE /:id routes ──────────────────────
const flClientRegistry = require('./flClientRegistry');
app.use('/fl', flClientRegistry);

// Legacy /fl/clients/register still works (delegates to old flClient.js)
app.post('/fl/clients/register', async (req, res) => {
  try {
    const client = await registerClient(req.body);
    console.log(`[api] FL client registered: ${client.client_id} (${client.name})`);
    res.status(201).json(client);
  } catch (err) {
    console.error('[api] POST /fl/clients/register error:', err.message);
    res.status(400).json({ error: err.message });
  }
});

app.post('/fl/clients/:client_id/heartbeat', async (req, res) => {
  try {
    const { client_id } = req.params;
    const { status } = req.body || {};
    const client = await updateHeartbeat(client_id, status);
    console.log(`[api] FL client heartbeat: ${client.client_id} (status: ${client.status})`);
    res.json(client);
  } catch (err) {
    console.error(`[api] POST /fl/clients/${req.params.client_id}/heartbeat error:`, err.message);
    const statusCode = err.message.includes('not found') ? 404 : 400;
    res.status(statusCode).json({ error: err.message });
  }
});

app.post('/fl/clients/heartbeat', async (req, res) => {
  try {
    const { client_id, status } = req.body || {};
    if (!client_id) return res.status(400).json({ error: 'client_id is required' });
    const client = await updateHeartbeat(client_id, status);
    console.log(`[api] FL client heartbeat: ${client.client_id} (status: ${client.status})`);
    res.json(client);
  } catch (err) {
    console.error('[api] POST /fl/clients/heartbeat error:', err.message);
    const statusCode = err.message.includes('not found') ? 404 : 400;
    res.status(statusCode).json({ error: err.message });
  }
});

app.post('/fl/jobs/training', async (req, res) => {
  const { client_id, fl_round, queue = 'default', max_attempts = 5, ...extraPayload } = req.body;

  if (!client_id) {
    return res.status(400).json({ error: 'client_id is required' });
  }
  if (fl_round === undefined || fl_round === null) {
    return res.status(400).json({ error: 'fl_round is required' });
  }

  const payload = {
    client_id,
    fl_round,
    ...extraPayload,
  };

  try {
    const [job] = await query(
      `INSERT INTO jobs (name, queue, payload, max_attempts, run_at)
       VALUES ($1, $2, $3, $4, now())
       RETURNING id, name, queue, status, created_at, run_at`,
      ['fl_training', queue, JSON.stringify(payload), max_attempts]
    );

    await enqueue(queue, job.id);
    console.log(`[api] FL training job created: ${job.id} for client ${client_id}, round ${fl_round}`);
    broadcastJobUpdate(job);
    res.status(201).json(job);
  } catch (err) {
    console.error('[api] POST /fl/jobs/training error:', err.message);
    res.status(500).json({ error: 'failed to create FL training job' });
  }
});



const PORT = process.env.PORT || 3000;
startWebSocketServer();
startScheduler();
app.listen(PORT, () => console.log(`[api] listening on http://localhost:${PORT}`));

const { createWorkflow } = require('./workflow');

app.post('/workflows', async (req, res) => {
  const { name, steps } = req.body;
  if (!name || !steps || !Array.isArray(steps) || steps.length === 0) {
    return res.status(400).json({ error: 'name and steps[] are required' });
  }
  try {
    const workflow = await createWorkflow(name, steps);
    res.status(201).json(workflow);
  } catch (err) {
    console.error('[api] POST /workflows error:', err.message);
    res.status(400).json({ error: err.message });
  }
});

app.get('/workflows/:id', async (req, res) => {
  try {
    const [workflow] = await query(
      `SELECT * FROM workflows WHERE id = $1`, [req.params.id]
    );
    if (!workflow) return res.status(404).json({ error: 'workflow not found' });

    const steps = await query(
      `SELECT ws.*, j.status as job_status, j.error as job_error
       FROM workflow_steps ws
       LEFT JOIN jobs j ON j.id = ws.job_id
       WHERE ws.workflow_id = $1
       ORDER BY ws.created_at`,
      [req.params.id]
    );

    res.json({ ...workflow, steps });
  } catch (err) {
    console.error('[api] GET /workflows/:id error:', err.message);
    res.status(500).json({ error: 'failed to fetch workflow' });
  }
});

app.get('/workflows', async (req, res) => {
  try {
    const workflows = await query(
      `SELECT w.*, COUNT(ws.id)::int AS step_count
       FROM workflows w
       LEFT JOIN workflow_steps ws ON ws.workflow_id = w.id
       GROUP BY w.id
       ORDER BY w.created_at DESC LIMIT 20`
    );
    res.json(workflows);
  } catch (err) {
    res.status(500).json({ error: 'failed to list workflows' });
  }
});

const { onStepComplete } = require('./workflow');

app.post('/internal/step-complete', async (req, res) => {
  const { workflow_id, step_id, success, error } = req.body;
  try {
    await onStepComplete(workflow_id, step_id, success, error);
    const jobs = await query('SELECT * FROM jobs WHERE id = (SELECT job_id FROM workflow_steps WHERE id = $1)', [step_id]);
    if (jobs[0]) broadcastJobUpdate(jobs[0]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[api] step-complete error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

const { generateWorkflowFromText } = require('./ai');

app.post('/workflows/generate', async (req, res) => {
  const { description } = req.body;
  if (!description) return res.status(400).json({ error: 'description is required' });
  try {
    console.log('[api] NL workflow request:', description);
    const workflowDef = await generateWorkflowFromText(description);
    const workflow = await createWorkflow(workflowDef.name, workflowDef.steps);
    res.status(201).json({ workflow, generated: workflowDef });
  } catch (err) {
    console.error('[api] /workflows/generate error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/jobs/:id/requeue', async (req, res) => {
  try {
    const [job] = await query(
      `UPDATE jobs SET status = 'pending', attempts = 0, error = NULL, run_at = NULL
       WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!job) return res.status(404).json({ error: 'job not found' });
    await enqueue(job.queue, job.id);
    broadcastJobUpdate(job);
    console.log(`[api] job ${job.id} requeued manually`);
    res.json(job);
  } catch (err) {
    console.error('[api] requeue error:', err.message);
    res.status(500).json({ error: 'failed to requeue job' });
  }
});

const { findReplacementClient } = require('./flClient');
const { broadcastClientUpdate, broadcastEvent } = require('./ws');

// ── Dataset Proxy Endpoints (MedMNIST PathMNIST) ───────────────────────────
const FL_SERVICE_URL = process.env.FL_SERVICE_URL || 'http://127.0.0.1:8000';

app.get('/fl/dataset-info', async (_req, res) => {
  try {
    const resp = await fetch(`${FL_SERVICE_URL}/fl/dataset-info`);
    if (!resp.ok) {
      return res.status(resp.status).json({ error: 'FL service returned ' + resp.status });
    }
    const data = await resp.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Failed to contact FL service: ' + err.message, dataset: 'PathMNIST', available: false });
  }
});

app.get('/fl/dataset/samples', async (req, res) => {
  try {
    const url = new URL(`${FL_SERVICE_URL}/fl/dataset/samples`);
    for (const [k, v] of Object.entries(req.query)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }
    const resp = await fetch(url.toString());
    const data = await resp.json();
    res.status(resp.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'Failed to fetch samples: ' + err.message, samples: [] });
  }
});

app.get('/fl/dataset/partition-preview', async (req, res) => {
  try {
    const url = new URL(`${FL_SERVICE_URL}/fl/dataset/partition-preview`);
    for (const [k, v] of Object.entries(req.query)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const resp = await fetch(url.toString());
    const data = await resp.json();
    res.status(resp.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'Failed to preview partitioning: ' + err.message });
  }
});

app.get('/fl/status', async (req, res) => {
  try {
    const clients = await query(`SELECT status, count(*)::int FROM fl_clients GROUP BY status`);
    const jobs = await query(`SELECT status, count(*)::int FROM jobs WHERE name = 'fl_training' GROUP BY status`);
    const rounds = await query(`SELECT MAX((payload->>'fl_round')::int) as max_round FROM jobs WHERE name = 'fl_training'`);

    const clientStats = { total: 0, active: 0, available: 0, busy: 0, unhealthy: 0, offline: 0, inactive: 0, blacklisted: 0 };
    clients.forEach(c => {
      clientStats.total += c.count;
      if (c.status in clientStats) clientStats[c.status] = c.count;
    });

    const jobStats = { total: 0, done: 0, running: 0, pending: 0, retrying: 0, failed: 0 };
    jobs.forEach(j => {
      jobStats.total += j.count;
      if (j.status in jobStats) jobStats[j.status] = j.count;
    });

    res.json({
      clients: clientStats,
      jobs: jobStats,
      current_round: (rounds[0] && rounds[0].max_round) ? rounds[0].max_round : 1
    });
  } catch (err) {
    console.error('[api] GET /fl/status error:', err.message);
    res.status(500).json({ error: 'failed to fetch FL status' });
  }
});

app.get('/fl/activity', async (req, res) => {
  try {
    const recentJobs = await query(`
      SELECT id, name, status, error, payload, created_at, updated_at
      FROM jobs
      ORDER BY updated_at DESC
      LIMIT 20
    `);
    res.json(recentJobs);
  } catch (err) {
    console.error('[api] GET /fl/activity error:', err.message);
    res.status(500).json({ error: 'failed to fetch activity' });
  }
});

app.post('/fl/simulate-failure', async (req, res) => {
  try {
    let targetClientId = req.body ? req.body.client_id : null;

    if (!targetClientId) {
      const candidates = await query(`SELECT client_id FROM fl_clients WHERE status IN ('busy', 'available') ORDER BY status DESC LIMIT 1`);
      if (candidates.length > 0) targetClientId = candidates[0].client_id;
    }

    if (!targetClientId) {
      return res.status(400).json({ error: 'No active FL client available to simulate failure.' });
    }

    const [failedClient] = await query(`
      UPDATE fl_clients
      SET status = 'unhealthy', failure_count = failure_count + 1, last_heartbeat = now()
      WHERE client_id = $1
      RETURNING *
    `, [targetClientId]);

    if (failedClient) broadcastClientUpdate(failedClient);

    const activeJobs = await query(`
      SELECT * FROM jobs
      WHERE name = 'fl_training' AND status IN ('running', 'pending')
        AND (payload->>'client_id') = $1
      LIMIT 1
    `, [targetClientId]);

    let replacementClient = null;
    let rescheduledJob = null;

    if (activeJobs.length > 0) {
      const job = activeJobs[0];
      replacementClient = await findReplacementClient(targetClientId);

      if (replacementClient) {
        const updatedPayload = { ...job.payload, client_id: replacementClient.client_id };
        const [updatedJob] = await query(`
          UPDATE jobs
          SET payload = $1, status = 'pending', worker_id = NULL, error = $2
          WHERE id = $3
          RETURNING *
        `, [
          JSON.stringify(updatedPayload),
          `Simulated failure on ${targetClientId}; reassigned to ${replacementClient.client_id}`,
          job.id
        ]);

        await enqueue(job.queue, job.id);
        rescheduledJob = updatedJob;
        broadcastJobUpdate(updatedJob);
      }
    }

    const eventMsg = {
      timestamp: new Date().toISOString(),
      type: 'client_failure_simulated',
      failed_client_id: targetClientId,
      replacement_client_id: replacementClient ? replacementClient.client_id : null,
      job_id: rescheduledJob ? rescheduledJob.id : null
    };
    broadcastEvent(eventMsg);

    res.json({
      ok: true,
      message: `Simulated failure on client '${targetClientId}'`,
      failed_client: failedClient,
      replacement_client: replacementClient,
      rescheduled_job: rescheduledJob
    });
  } catch (err) {
    console.error('[api] POST /fl/simulate-failure error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
//  OBJECTIVE 2 — Intelligent Client Selection Routes
// ═══════════════════════════════════════════════════════════════════════════

const {
  createAndRunRound,
  getRoundDetail,
  listRounds,
  getClientScores,
  syncRoundStatus,
} = require('./flRound');
const { runExperiment, runAblation, assertAblationCap, startMultiRoundExperiment, getExperiment, listExperiments, recoverInterruptedExperiments } = require('./flExperiment');
recoverInterruptedExperiments().catch((err) => console.error('[startup] experiment recovery error:', err.message));
const { registerSimulatedClients }     = require('./simulatedClients');

app.post('/fl/experiments', async (req, res) => {
  try {
    const exp = await startMultiRoundExperiment(req.body || {});
    res.status(202).json({ experiment: exp });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/fl/experiments', async (req, res) => {
  try {
    const rows = await listExperiments(parseInt(req.query.limit, 10) || 30);
    res.json({ experiments: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/fl/experiments/:id', async (req, res) => {
  try {
    const exp = await getExperiment(req.params.id);
    if (!exp) return res.status(404).json({ error: 'Experiment not found' });
    res.json({ experiment: exp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /fl/clients/scores ───────────────────────────────────────────────────
// Score all currently registered FL clients (no round created).
// Used by the dashboard "Live Client Scores" panel.
app.get('/fl/clients/scores', async (req, res) => {
  try {
    const scores = await getClientScores();
    res.json(scores);
  } catch (err) {
    console.error('[api] GET /fl/clients/scores error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /fl/rounds ──────────────────────────────────────────────────────────
// Body: { round_number, k?, strategy?, weights?, duration_ms?, fail_prob?, queue?, seed? }
app.post('/fl/rounds', async (req, res) => {
  const {
    round_number,
    k = 3,
    strategy = 'intelligent',
    weights,
    duration_ms = 800,
    fail_prob = 0,
    queue = 'default',
    seed = null,
  } = req.body || {};

  if (round_number === undefined || round_number === null) {
    return res.status(400).json({ error: 'round_number is required' });
  }

  try {
    const result = await createAndRunRound({ round_number, k, strategy, weights, duration_ms, fail_prob, queue, seed });
    console.log(`[api] FL round ${round_number} started (strategy=${strategy})`);
    broadcastEvent({ type: 'fl_round_started', ...result.round, selected_clients: result.selection.selected.map(s => s.client_id) });
    res.status(201).json(result);
  } catch (err) {
    console.error('[api] POST /fl/rounds error:', err.message || err);
    res.status(err.code || 400).json({ error: err.message || err });
  }
});

// ── GET /fl/rounds ───────────────────────────────────────────────────────────
// List all FL rounds (newest first) with aggregate selection stats.
app.get('/fl/rounds', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || 50, 10);
    const rounds = await listRounds(limit);
    res.json(rounds);
  } catch (err) {
    console.error('[api] GET /fl/rounds error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /fl/rounds/:id ───────────────────────────────────────────────────────
// Get full detail for a specific FL round: selection scores, jobs, status.
app.get('/fl/rounds/:id', async (req, res) => {
  try {
    const detail = await getRoundDetail(req.params.id);
    if (!detail) return res.status(404).json({ error: 'round not found' });
    res.json(detail);
  } catch (err) {
    console.error('[api] GET /fl/rounds/:id error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /fl/rounds/:id/sync ─────────────────────────────────────────────────
// Sync the round status based on current job states.
app.post('/fl/rounds/:id/sync', async (req, res) => {
  try {
    const status = await syncRoundStatus(req.params.id);
    if (!status) return res.status(404).json({ error: 'round not found or no jobs' });
    res.json(status);
  } catch (err) {
    console.error('[api] POST /fl/rounds/:id/sync error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /fl/experiment ──────────────────────────────────────────────────────
// Run the full O2 baseline comparison experiment.
// Body: { rounds?, k?, duration_ms?, fail_prob?, reset? }
// This is a long-running operation — client should poll for completion.
app.post('/fl/experiment', async (req, res) => {
  const {
    rounds     = 5,
    k          = 3,
    duration_ms = 600,
    fail_prob  = 0.15,
    reset      = true,
  } = req.body || {};

  try {
    console.log(`[api] POST /fl/experiment — starting O2 comparison experiment`);
    broadcastEvent({ type: 'experiment_started', config: { rounds, k, duration_ms, fail_prob } });

    const results = await runExperiment({ rounds, k, duration_ms, fail_prob, reset });

    broadcastEvent({ type: 'experiment_completed', experiment_id: results.experiment_id, comparison: results.comparison });
    res.json(results);
  } catch (err) {
    console.error('[api] POST /fl/experiment error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /fl/setup-clients ───────────────────────────────────────────────────
app.post('/fl/setup-clients', async (req, res) => {
  try {
    const clients = await registerSimulatedClients();
    console.log(`[api] POST /fl/setup-clients — ${clients.length} simulated clients registered`);
    res.json({ ok: true, count: clients.length, clients: clients.map(c => c.client_id) });
  } catch (err) {
    console.error('[api] POST /fl/setup-clients error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /fl/ablation ────────────────────────────────────────────────────────
// Start a background ablation study. Returns job_id immediately.
app.post('/fl/ablation', async (req, res) => {
  try {
    const { weight_configs, seeds = [42], rounds = 5, k = 3, duration_ms = 600, fail_prob = 0.15 } = req.body || {};
    if (!weight_configs || !Array.isArray(weight_configs) || weight_configs.length === 0) {
      return res.status(400).json({ error: 'weight_configs[] is required' });
    }
    if (!Array.isArray(seeds) || seeds.length === 0 || !Number.isInteger(rounds) || rounds < 1) {
      return res.status(400).json({ error: 'seeds[] and integer rounds>=1 required' });
    }
    assertAblationCap(weight_configs.length, seeds.length, rounds);
    // Create ablation record
    const [ablation] = await query(
      `INSERT INTO fl_ablation_runs (config) VALUES ($1) RETURNING *`,
      [JSON.stringify({ weight_configs, seeds, rounds, k, duration_ms, fail_prob })]
    );

    // Fire and forget
    runAblation({ weight_configs, seeds, rounds, k, duration_ms, fail_prob, ablationId: ablation.id })
      .then(() => console.log(`[api] ablation ${ablation.id} completed`))
      .catch(err => console.error(`[api] ablation ${ablation.id} failed:`, err.message || err));

    res.status(202).json({ job_id: ablation.id, status: 'pending' });
  } catch (err) {
    console.error('[api] POST /fl/ablation error:', err.message || err);
    res.status(typeof err.code === 'number' ? err.code : 500).json({ error: err.message || String(err) }); 
   }
}
);

// ── GET /fl/ablation/:id ─────────────────────────────────────────────────────
app.get('/fl/ablation/:id', async (req, res) => {
  try {
    const [ablation] = await query(`SELECT * FROM fl_ablation_runs WHERE id = $1`, [req.params.id]);
    if (!ablation) return res.status(404).json({ error: 'ablation run not found' });
    res.json(ablation);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Global error handler (maps {code:N} throws to HTTP N) ────────────────────
app.use((err, _req, res, _next) => {
  const status = typeof err.code === 'number' && err.code >= 400 && err.code < 600 ? err.code : 500;
  console.error(`[api] error ${status}:`, err.message || err);
  res.status(status).json({ error: err.message || 'Internal server error' });
});
