/**
 * flRound.js — FL Round Orchestration
 * =====================================
 * Manages the lifecycle of a single FL round:
 *  1. Create fl_rounds record
 *  2. Fetch active pool from fl_clients
 *  3. Run selection via clientSelector.selectClients
 *  4. Persist to fl_round_clients (NOT fl_selection_results)
 *  5. Enqueue fl_training jobs
 *  6. Decrement cooldown_rounds_left for all clients
 */

'use strict';

const { query } = require('./db');
const { enqueue } = require('./queue');
const { selectClients, getRoundClients, mulberry32, seedToUint32 } = require('./clientSelector');
const { scoreAllClients, DEFAULT_WEIGHTS } = require('./clientScoring');
const { getClientBehaviour } = require('./simulatedClients');
const FL_SERVICE_URL = process.env.FL_SERVICE_URL || 'http://localhost:8000';

function shouldFail(seed, clientId, roundNumber, prob) {
  return seed != null
    ? mulberry32(seedToUint32(`${seed}-${clientId}-${roundNumber}`))() < prob
    : Math.random() < prob;
}

/**
 * Ensures global model is initialized in fl-service.
 */
async function ensureModelInit(runId, seed = 42, dataset = 'pathmnist') {
  try {
    await fetch(`${FL_SERVICE_URL}/fl/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_id: runId, seed, dataset })
    });
  } catch (err) {
    console.warn(`[fl-round] Model init warning (${err.message}). Is fl-service running?`);
  }
}
/**
 * createAndRunRound — main entry point for starting an FL round.
 *
 * @param {Object} options
 *   @param {number} options.round_number
 *   @param {number} options.k
 *   @param {string} options.strategy  'intelligent' | 'random' | 'epsilon_greedy'
 *   @param {Object} options.weights   weight override (optional)
 *   @param {number} options.duration_ms
 *   @param {number} options.fail_prob
 *   @param {string} options.queue
 *   @param {*}      options.seed      PRNG seed for reproducibility
 */
async function createAndRunRound({
  round_number,
  k = 3,
  strategy = 'intelligent',
  weights = DEFAULT_WEIGHTS,
  duration_ms = 800,
  fail_prob = 0,
  queue = 'default',
  seed = null,
  algorithm = 'fedavg',
  dataset = 'pathmnist',
  distribution = 'non_iid',
  mu = 0.01,
  local_epochs = 1,
  lr = 0.01,
  batch_size = 64,
  alpha = 0.5,
  run_id = null,
  experiment_id = null,
} = {}) {
  if (round_number === undefined || round_number === null) {
    throw new Error('round_number is required');
  }
  if (!['intelligent', 'random', 'epsilon_greedy'].includes(strategy)) {
    throw new Error(`strategy must be 'intelligent', 'random', or 'epsilon_greedy'`);
  }
  const kNum = parseInt(k, 10);
  if (isNaN(kNum) || kNum < 1) throw new Error('k must be a positive integer');

  const startedAt = new Date();
  const runId = run_id || `fl_run_${algorithm}_${dataset}`;

  // Initialize model in fl-service if not already initialized
  await ensureModelInit(runId, seed || 42, dataset);

  // 1. Create fl_rounds record
  const [round] = await query(
    `INSERT INTO fl_rounds (round_number, strategy, k, status, started_at, experiment_id)
     VALUES ($1, $2, $3, 'running', $4, $5) RETURNING *`,
    [round_number, strategy, kNum, startedAt, experiment_id]
  );

  // 2. Fetch active pool
  const pool = await query(`SELECT * FROM fl_clients WHERE status = 'active'`);

  if (pool.length === 0) {
    await query(
      `UPDATE fl_rounds SET status = 'failed', completed_at = now() WHERE id = $1`,
      [round.id]
    );
    throw new Error('No FL clients registered. Register clients before starting a round.');
  }

  // 3. Run selection (writes to fl_round_clients)
  const selection = await selectClients({
    strategy, k: kNum, weights, pool, seed, roundId: round.id,
  });

  // 4. Enqueue fl_training jobs for each selected client
  const jobs = [];
  let partIndex = 0;
  for (const scoredClient of selection.selected) {
    // Determine per-client failure probability from metadata
    const client = scoredClient._client || {};
    const behaviour = getClientBehaviour(client);
    const effectiveFailProb = parseFloat(fail_prob) || behaviour.dropout_prob || 0;

    const failNow = shouldFail(seed, scoredClient.client_id, round_number, effectiveFailProb);

    const [job] = await query(
      `INSERT INTO jobs (name, queue, payload, max_attempts, run_at)
       VALUES ($1, $2, $3, $4, now()) RETURNING id, name, queue, status, created_at`,
      [
        'fl_training',
        queue,
        JSON.stringify({
          client_id: scoredClient.client_id,
          fl_round: round_number,
          round_id: round.id,
          run_id: runId,
          model_version: round_number - 1,
          algorithm,
          dataset,
          distribution,
          mu: parseFloat(mu) || 0.01,
          local_epochs: parseInt(local_epochs, 10) || 1,
          lr: parseFloat(lr) || 0.01,
          batch_size: parseInt(batch_size, 10) || 64,
          alpha: parseFloat(alpha) || 0.5,
          num_clients: pool.length,
          partition_index: partIndex,
          strategy,
          duration_ms: parseInt(duration_ms, 10) || 800,
          should_fail: failNow,
        }),
        5,
      ]
    );
    await enqueue(queue, job.id);
    jobs.push(job);
    partIndex++;
  }

  // 5. Decrement cooldown_rounds_left for all clients (round-based cooldown)
  await query(
    `UPDATE fl_clients SET cooldown_rounds_left = GREATEST(0, cooldown_rounds_left - 1)
     WHERE cooldown_rounds_left > 0`
  );

  // If no clients selected, mark failed
  if (selection.selected.length === 0) {
    await query(
      `UPDATE fl_rounds SET status = 'failed', completed_at = now() WHERE id = $1`,
      [round.id]
    );
  }

  console.log(
    `[fl-round] Round ${round_number} started | strategy=${strategy} | ` +
    `eligible=${selection.eligible_count}/${selection.total_count} | ` +
    `selected=${selection.k_selected}/${kNum} | jobs=${jobs.length}`
  );

  return { round, selection, jobs };
}

/**
 * getRoundDetail — fetch a round with its selection from fl_round_clients.
 */
async function getRoundDetail(roundId) {
  const [round] = await query(`SELECT * FROM fl_rounds WHERE id = $1`, [roundId]);
  if (!round) return null;
  const selectionResults = await getRoundClients(roundId);
  const roundJobs = await query(
    `SELECT id, status, payload, created_at, updated_at
     FROM jobs WHERE name = 'fl_training' AND (payload->>'round_id') = $1`,
    [roundId]
  );
  return { ...round, selection_results: selectionResults, jobs: roundJobs };
}

/**
 * listRounds — list all fl_rounds, newest first, with aggregate stats from fl_round_clients.
 */
async function listRounds(limit = 50) {
  return await query(
    `SELECT r.*,
       COUNT(rc.id)::int AS total_clients_scored,
       COUNT(CASE WHEN rc.selected THEN 1 END)::int AS clients_selected,
       AVG(CASE WHEN rc.selected THEN rc.score END)::numeric(5,4) AS avg_selected_score,
       AVG(CASE WHEN rc.selected THEN (rc.breakdown->>'reliability')::numeric END)::numeric(5,4) AS avg_selected_reliability
     FROM fl_rounds r
     LEFT JOIN fl_round_clients rc ON rc.round_id = r.id
     GROUP BY r.id
     ORDER BY r.created_at DESC
     LIMIT $1`,
    [limit]
  );
}

/**
 * getClientScores — score all active clients without starting a round.
 */
async function getClientScores(weights = DEFAULT_WEIGHTS) {
  const pool = await query(`SELECT * FROM fl_clients WHERE status = 'active'`);
  const allClients = await query(`SELECT * FROM fl_clients ORDER BY client_id`);
  return scoreAllClients(allClients, weights, pool);
}

const syncingRounds = new Set();

/**
 * syncRoundStatus — check whether all fl_training jobs for a round are done/failed.
 * Idempotent and concurrency-safe: prevents duplicate aggregation.
 */
async function syncRoundStatus(roundId) {
  if (syncingRounds.has(roundId)) {
    return null;
  }
  syncingRounds.add(roundId);

  try {
    const [round] = await query(`SELECT id, status FROM fl_rounds WHERE id = $1`, [roundId]);
    if (!round || ['done', 'failed'].includes(round.status)) {
      return round ? { roundId, status: round.status, alreadyTerminal: true } : null;
    }

    const roundJobs = await query(
      `SELECT status FROM jobs
       WHERE name = 'fl_training' AND (payload->>'round_id') = $1`,
      [roundId]
    );

    if (roundJobs.length === 0) return null;

    const allDone = roundJobs.every(j => j.status === 'done');
    const anyFailed = roundJobs.some(j => j.status === 'failed');
    const allFinished = roundJobs.every(j => ['done', 'failed'].includes(j.status));

    let newStatus = 'running';
    if (allDone) newStatus = 'done';
    else if (allFinished && anyFailed) newStatus = 'failed';

    if (newStatus === 'failed') {
      await query(
        `UPDATE fl_rounds SET status = 'failed', completed_at = now() WHERE id = $1 AND status = 'running'`,
        [roundId]
      );
      return { roundId, status: 'failed', jobs: roundJobs };
    }

    if (newStatus === 'done') {
      try {
        const doneJobs = await query(
          `SELECT payload FROM jobs WHERE name = 'fl_training' AND (payload->>'round_id') = $1 AND status = 'done'`,
          [roundId]
        );
        if (doneJobs.length > 0) {
          const firstP = doneJobs[0].payload || {};
          const runId = firstP.run_id || `fl_run_main`;
          const flRoundNum = firstP.fl_round || 1;
          const algorithm = firstP.algorithm || 'fedavg';
          const dataset = firstP.dataset || 'pathmnist';
          const modelVersion = firstP.model_version !== undefined ? firstP.model_version : flRoundNum - 1;

          // Extract and validate actual num_samples from each completed client job
          const updates = [];
          for (const j of doneJobs) {
            const p = j.payload || {};
            const numSamples = parseInt(p.num_samples, 10);
            if (!p.client_id) {
              console.warn(`[fl-round] Skipping job with missing client_id`);
              continue;
            }
            if (isNaN(numSamples) || numSamples <= 0) {
              throw new Error(`Invalid or missing num_samples (${p.num_samples}) for client '${p.client_id}'`);
            }
            updates.push({
              client_id: p.client_id,
              num_samples: numSamples,
            });
          }

          if (updates.length === 0) {
            throw new Error(`Cannot aggregate round ${flRoundNum}: zero valid client updates found`);
          }

          const totalSamples = updates.reduce((sum, u) => sum + u.num_samples, 0);
          console.log(`[fl-round] Triggering aggregation for round ${flRoundNum} with ${updates.length} client updates (total samples: ${totalSamples})...`);
          updates.forEach((u) => {
            const weight = (u.num_samples / totalSamples).toFixed(4);
            console.log(`  → Client '${u.client_id}': samples=${u.num_samples}, weight=${weight}`);
          });

          const aggRes = await fetch(`${FL_SERVICE_URL}/fl/aggregate-sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              step_id: `agg_${flRoundNum}_${Date.now()}`,
              run_id: runId,
              round: flRoundNum,
              model_version: modelVersion,
              algorithm,
              updates,
              dataset,
            })
          });

          if (!aggRes.ok) {
            throw new Error(`Aggregation failed with HTTP ${aggRes.status}`);
          }

          const aggData = await aggRes.json();
          console.log(`[fl-round] Aggregation successful. New model version: ${aggData.result?.new_model_version}`);

          // Evaluate global model on held-out test split
          const evalRes = await fetch(`${FL_SERVICE_URL}/fl/evaluate-sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              step_id: `eval_${flRoundNum}_${Date.now()}`,
              run_id: runId,
              round: flRoundNum,
              model_version: aggData.result?.new_model_version || (modelVersion + 1),
              dataset,
            })
          });

          if (!evalRes.ok) {
            throw new Error(`Evaluation failed with HTTP ${evalRes.status}`);
          }

          const evalData = await evalRes.json();
          const evalAcc = evalData.result?.accuracy ?? null;
          const evalLoss = evalData.result?.loss ?? null;
          const newVersion = aggData.result?.new_model_version ?? (modelVersion + 1);
          console.log(`[fl-round] Global Evaluation -> Accuracy: ${evalAcc?.toFixed?.(4) ?? evalAcc}, Loss: ${evalLoss?.toFixed?.(4) ?? evalLoss}`);

          await query(
            `UPDATE fl_rounds
             SET status = 'done', completed_at = now(), accuracy = $2, loss = $3, model_version = $4, total_samples = $5
             WHERE id = $1 AND status = 'running'`,
            [roundId, evalAcc, evalLoss, newVersion, totalSamples]
          );
          return { roundId, status: 'done', accuracy: evalAcc, loss: evalLoss, model_version: newVersion, total_samples: totalSamples, jobs: roundJobs };
        }

        await query(
          `UPDATE fl_rounds SET status = 'done', completed_at = now() WHERE id = $1 AND status = 'running'`,
          [roundId]
        );
      } catch (aggErr) {
        console.error('[fl-round] Aggregation/Evaluation trigger error:', aggErr.message);
        await query(
          `UPDATE fl_rounds SET status = 'failed', completed_at = now() WHERE id = $1 AND status = 'running'`,
          [roundId]
        );
        return { roundId, status: 'failed', error: aggErr.message, jobs: roundJobs };
      }
    }

    return { roundId, status: newStatus, jobs: roundJobs };
  } finally {
    syncingRounds.delete(roundId);
  }
}

module.exports = {
  createAndRunRound,
  getRoundDetail,
  listRounds,
  getClientScores,
  syncRoundStatus,
  shouldFail,
};
