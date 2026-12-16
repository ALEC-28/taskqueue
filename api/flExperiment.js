/**
 * flExperiment.js — FL Experiment Runner (with Ablation)
 * ======================================================
 * Runs controlled FL experiments comparing strategies.
 * Supports custom weights and an ablation endpoint.
 *
 * REAL:   TaskQueue scheduling, Redis, PostgreSQL state, timing, heartbeats.
 * SIMULATED: Model accuracy (formula-based proxy).
 */

'use strict';

const { query } = require('./db');
const { createAndRunRound, syncRoundStatus, getRoundDetail } = require('./flRound');
const { refreshHeartbeats } = require('./simulatedClients');
const { DEFAULT_WEIGHTS } = require('./clientScoring');

// ── Experiment constants ────────────────────────────────────────────────────
const BASE_ACCURACY = 0.50;
const LAMBDA = 0.40;
const POLL_INTERVAL_MS = 500;
const ROUND_TIMEOUT_MS = 30000;
const MAX_ABLATION_RUNS = 500;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/**
 * computeSimulatedAccuracy — proxy metric for model quality.
 */
function computeSimulatedAccuracy(roundNumber, selectedResults) {
  if (!selectedResults || selectedResults.length === 0) return BASE_ACCURACY;

  const roundQuality = selectedResults.reduce((sum, r) => {
    const dq = parseFloat(r.data_quality || r.data_quality_score || (r.breakdown?.data_quality) || 0.5);
    const rel = parseFloat(r.reliability || r.reliability_score || (r.breakdown?.reliability) || 0.5);
    return sum + (dq * rel);
  }, 0) / selectedResults.length;

  const acc = BASE_ACCURACY + (1 - BASE_ACCURACY) * (1 - Math.exp(-roundQuality * roundNumber * LAMBDA));
  return parseFloat(Math.min(acc, 0.999).toFixed(4));
}

/**
 * waitForRound — poll until all jobs finish or timeout.
 */
async function waitForRound(roundId, jobCount) {
  const start = Date.now();
  while (Date.now() - start < ROUND_TIMEOUT_MS) {
    const status = await syncRoundStatus(roundId);
    if (status && (status.status === 'done' || status.status === 'failed')) break;
    if (status) {
      const finished = status.jobs.filter(j => ['done', 'failed'].includes(j.status)).length;
      if (finished >= jobCount) break;
    }
    await sleep(POLL_INTERVAL_MS);
  }

  const elapsed = Date.now() - start;
  const finalJobs = await query(
    `SELECT status FROM jobs WHERE name='fl_training' AND (payload->>'round_id') = $1`,
    [roundId]
  );

  return {
    timedOut: elapsed >= ROUND_TIMEOUT_MS,
    elapsed_ms: elapsed,
    successes: finalJobs.filter(j => j.status === 'done').length,
    failures: finalJobs.filter(j => j.status === 'failed').length,
    total_jobs: finalJobs.length,
  };
}

async function countRecoveryEvents(roundId) {
  const result = await query(
    `SELECT COUNT(*)::int AS cnt FROM jobs
     WHERE name = 'fl_training' AND (payload->>'round_id') = $1 AND error IS NOT NULL`,
    [roundId]
  );
  return result[0]?.cnt || 0;
}

/**
 * runStrategy — run N rounds with a given strategy + weights.
 */
async function runStrategy({ strategy, rounds = 5, k = 3, duration_ms = 600, fail_prob = 0.15, weights = DEFAULT_WEIGHTS, seed = null } = {}) {
  const roundsData = [];
  let runningAccuracy = BASE_ACCURACY;

  console.log(`\n[experiment] ═══════════════════════════════════════`);
  console.log(`[experiment] Starting ${strategy.toUpperCase()} strategy — ${rounds} rounds, K=${k}`);
  console.log(`[experiment] ═══════════════════════════════════════`);

  for (let r = 1; r <= rounds; r++) {
    console.log(`[experiment] [${strategy}] Round ${r}/${rounds}...`);
    await refreshHeartbeats();
    const roundStart = Date.now();

    const { round, selection, jobs } = await createAndRunRound({
      round_number: r, k, strategy, weights, duration_ms, fail_prob,
      seed: seed != null ? `${seed}-${strategy}-r${r}` : null,
    });

    const completion = await waitForRound(round.id, jobs.length);
    const roundElapsed = Date.now() - roundStart;

    const detail = await getRoundDetail(round.id);
    const selectedResults = (detail.selection_results || []).filter(r => r.selected);

    const roundAccuracy = computeSimulatedAccuracy(r, selectedResults);
    runningAccuracy = Math.max(runningAccuracy, roundAccuracy);
    const loss = parseFloat((1 - runningAccuracy).toFixed(4));

    const avgTotalScore = selectedResults.length
      ? selectedResults.reduce((s, r) => s + parseFloat(r.score || r.total_score || 0), 0) / selectedResults.length : 0;
    const avgReliability = selectedResults.length
      ? selectedResults.reduce((s, r) => {
        const bd = typeof r.breakdown === 'string' ? JSON.parse(r.breakdown) : (r.breakdown || {});
        return s + parseFloat(bd.reliability || r.reliability_score || 0);
      }, 0) / selectedResults.length : 0;

    const recoveryEvents = await countRecoveryEvents(round.id);

    roundsData.push({
      round_number: r, round_id: round.id, strategy,
      k_requested: k, k_selected: selection.k_selected,
      eligible_clients: selection.eligible_count, total_clients: selection.total_count,
      selected_clients: selection.selected.map(s => s.client_id),
      avg_selected_score: parseFloat(avgTotalScore.toFixed(4)),
      avg_selected_reliability: parseFloat(avgReliability.toFixed(4)),
      simulated_accuracy: roundAccuracy, cumulative_accuracy: runningAccuracy,
      simulated_loss: loss, round_time_ms: roundElapsed,
      job_successes: completion.successes, job_failures: completion.failures,
      recovery_events: recoveryEvents,
      task_success_rate: completion.total_jobs > 0
        ? parseFloat((completion.successes / completion.total_jobs).toFixed(4)) : 0,
      timed_out: completion.timedOut,
    });

    console.log(
      `[experiment] [${strategy}] R${r} done | acc=${roundAccuracy} | loss=${loss} | ` +
      `time=${roundElapsed}ms | success=${completion.successes}/${completion.total_jobs}`
    );
  }

  const summary = {
    strategy, total_rounds: rounds, k, weights_used: weights,
    final_accuracy: runningAccuracy,
    final_loss: parseFloat((1 - runningAccuracy).toFixed(4)),
    avg_round_time_ms: Math.round(roundsData.reduce((s, r) => s + r.round_time_ms, 0) / rounds),
    total_job_failures: roundsData.reduce((s, r) => s + r.job_failures, 0),
    total_recovery_events: roundsData.reduce((s, r) => s + r.recovery_events, 0),
    total_successful_tasks: roundsData.reduce((s, r) => s + r.job_successes, 0),
    avg_selected_score: parseFloat((roundsData.reduce((s, r) => s + r.avg_selected_score, 0) / rounds).toFixed(4)),
    avg_selected_reliability: parseFloat((roundsData.reduce((s, r) => s + r.avg_selected_reliability, 0) / rounds).toFixed(4)),
    avg_task_success_rate: parseFloat((roundsData.reduce((s, r) => s + r.task_success_rate, 0) / rounds).toFixed(4)),
  };

  return { strategy, rounds_data: roundsData, summary };
}

/**
 * runExperiment — top-level: run both strategies, return comparison.
 */
async function runExperiment({
  rounds = 5, k = 3, duration_ms = 600, fail_prob = 0.15,
  reset = true, weights = DEFAULT_WEIGHTS, seed = null,
} = {}) {
  const experimentId = `exp-${Date.now()}`;
  const startedAt = new Date();

  console.log(`\n[experiment] ╔═══════════════════════════════════════╗`);
  console.log(`[experiment] ║  FL EXPERIMENT STARTED                ║`);
  console.log(`[experiment] ╚═══════════════════════════════════════╝`);

  if (reset) {
    const { registerSimulatedClients } = require('./simulatedClients');
    await registerSimulatedClients();
  }

  const randomResult = await runStrategy({ strategy: 'random', rounds, k, duration_ms, fail_prob, weights, seed });
  await sleep(2000);
  const intelligentResult = await runStrategy({ strategy: 'intelligent', rounds, k, duration_ms, fail_prob, weights, seed });

  const completedAt = new Date();
  const intSum = intelligentResult.summary;
  const randSum = randomResult.summary;

  const comparison = {
    accuracy_improvement: parseFloat((intSum.final_accuracy - randSum.final_accuracy).toFixed(4)),
    loss_reduction: parseFloat((randSum.final_loss - intSum.final_loss).toFixed(4)),
    avg_time_diff_ms: intSum.avg_round_time_ms - randSum.avg_round_time_ms,
    reliability_improvement: parseFloat((intSum.avg_selected_reliability - randSum.avg_selected_reliability).toFixed(4)),
    score_improvement: parseFloat((intSum.avg_selected_score - randSum.avg_selected_score).toFixed(4)),
    failure_reduction: randSum.total_job_failures - intSum.total_job_failures,
    recovery_reduction: randSum.total_recovery_events - intSum.total_recovery_events,
    task_success_improvement: parseFloat((intSum.avg_task_success_rate - randSum.avg_task_success_rate).toFixed(4)),
  };

  return {
    experiment_id: experimentId, started_at: startedAt, completed_at: completedAt,
    elapsed_ms: completedAt - startedAt,
    config: { rounds, k, duration_ms, fail_prob, weights },
    intelligent: intelligentResult, random: randomResult, comparison,
  };
}
function assertAblationCap(configs, seeds, rounds) {
  const total = configs * seeds * rounds;
  if (total > MAX_ABLATION_RUNS)
    throw { code: 400, message: `Ablation capped at ${MAX_ABLATION_RUNS} runs (got ${total})` };
  return total;
}

async function runAblation({ weight_configs = [], seeds = [42], rounds = 5, k = 3, duration_ms = 600, fail_prob = 0.15, ablationId = null } = {}) {
  assertAblationCap(weight_configs.length, seeds.length, rounds);
  if (ablationId) {
    await query(`UPDATE fl_ablation_runs SET status = 'running' WHERE id = $1`, [ablationId]);
  }

  const results = [];

  try {
    for (const config of weight_configs) {
      for (const seed of seeds) {
        console.log(`[ablation] Running config="${config.name}" seed=${seed}`);
        await refreshHeartbeats();

        const expResult = await runExperiment({
          rounds, k, duration_ms, fail_prob,
          weights: config.weights, reset: false, seed,
        });

        results.push({
          config_name: config.name,
          weights: config.weights,
          seed,
          intelligent: expResult.intelligent.summary,
          random: expResult.random.summary,
          comparison: expResult.comparison,
        });
      }
    }

    // Compute mean ± std for each config
    const configGroups = {};
    for (const r of results) {
      if (!configGroups[r.config_name]) configGroups[r.config_name] = [];
      configGroups[r.config_name].push(r);
    }

    const summary = Object.entries(configGroups).map(([name, runs]) => {
      const metrics = ['final_accuracy', 'avg_round_time_ms', 'total_job_failures', 'avg_task_success_rate'];
      const row = { config_name: name, weights: runs[0].weights, n_seeds: runs.length };

      for (const m of metrics) {
        const vals = runs.map(r => r.intelligent[m] || 0);
        const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
        const std = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);
        row[`intelligent_${m}_mean`] = parseFloat(mean.toFixed(4));
        row[`intelligent_${m}_std`] = parseFloat(std.toFixed(4));

        const rVals = runs.map(r => r.random[m] || 0);
        const rMean = rVals.reduce((s, v) => s + v, 0) / rVals.length;
        row[`random_${m}_mean`] = parseFloat(rMean.toFixed(4));
      }
      return row;
    });

    const output = { status: 'done', total_runs: totalRuns, results, summary };

    if (ablationId) {
      await query(
        `UPDATE fl_ablation_runs SET status = 'done', results = $1, completed_at = now() WHERE id = $2`,
        [JSON.stringify(output), ablationId]
      );
    }

    return output;
  } catch (err) {
    if (ablationId) {
      await query(
        `UPDATE fl_ablation_runs SET status = 'failed', error = $1, completed_at = now() WHERE id = $2`,
        [err.message || String(err), ablationId]
      );
    }
    throw err;
  }
}

const REAL_ROUND_TIMEOUT_MS = 180000;

async function waitForRealRound(roundId) {
  const start = Date.now();
  while (Date.now() - start < REAL_ROUND_TIMEOUT_MS) {
    const status = await syncRoundStatus(roundId);
    if (status && (status.status === 'done' || status.status === 'failed')) {
      return { timedOut: false, status: status.status, elapsed_ms: Date.now() - start };
    }
    const [row] = await query(`SELECT status FROM fl_rounds WHERE id = $1`, [roundId]);
    if (row && ['done', 'failed'].includes(row.status)) {
      return { timedOut: false, status: row.status, elapsed_ms: Date.now() - start };
    }
    await sleep(1000);
  }
  return { timedOut: true, status: 'failed', elapsed_ms: Date.now() - start };
}

function validateExperimentConfig(cfg = {}) {
  const rounds = parseInt(cfg.rounds ?? 2, 10);
  const k = parseInt(cfg.k ?? 3, 10);
  const local_epochs = parseInt(cfg.local_epochs ?? 1, 10);
  const batch_size = parseInt(cfg.batch_size ?? 64, 10);
  const lr = parseFloat(cfg.lr ?? 0.01);
  const mu = parseFloat(cfg.mu ?? 0.01);
  const alpha = parseFloat(cfg.alpha ?? 0.5);
  const fail_prob = parseFloat(cfg.fail_prob ?? 0);
  const seed = cfg.seed !== undefined && cfg.seed !== null ? parseInt(cfg.seed, 10) : 42;
  const algorithm = String(cfg.algorithm || 'fedavg').toLowerCase();
  const strategy = String(cfg.strategy || 'intelligent').toLowerCase();
  const distribution = String(cfg.distribution || 'non_iid').toLowerCase();
  const dataset = String(cfg.dataset || 'pathmnist').toLowerCase();

  if (isNaN(rounds) || rounds < 1 || rounds > 50) throw new Error('rounds must be between 1 and 50');
  if (isNaN(k) || k < 1) throw new Error('k must be >= 1');
  if (!['fedavg', 'fedprox'].includes(algorithm)) throw new Error("algorithm must be 'fedavg' or 'fedprox'");
  if (!['intelligent', 'random', 'epsilon_greedy'].includes(strategy)) throw new Error("strategy must be 'intelligent', 'random', or 'epsilon_greedy'");
  if (!['iid', 'non_iid'].includes(distribution)) throw new Error("distribution must be 'iid' or 'non_iid'");
  if (isNaN(fail_prob) || fail_prob < 0 || fail_prob > 1) throw new Error('fail_prob must be between 0 and 1');

  return {
    name: cfg.name || `${algorithm.toUpperCase()} | ${strategy} | ${distribution} (${rounds}r, k=${k})`,
    rounds, k, local_epochs, batch_size, lr, mu, alpha, fail_prob, seed,
    algorithm, strategy, distribution, dataset,
    weights: cfg.weights || DEFAULT_WEIGHTS,
  };
}

async function executeMultiRoundExperiment(expId, cfg) {
  const runId = `exp_${expId}`;
  const roundResults = [];
  let succeededRounds = 0;

  try {
    for (let r = 1; r <= cfg.rounds; r++) {
      const roundStart = Date.now();
      const existingRounds = await query(
        `SELECT * FROM fl_rounds WHERE experiment_id = $1 AND round_number = $2 LIMIT 1`,
        [expId, r]
      );
      let round = existingRounds[0];
      if (!round) {
        const created = await createAndRunRound({
          round_number: r,
          k: cfg.k,
          strategy: cfg.strategy,
          weights: cfg.weights,
          fail_prob: cfg.fail_prob,
          seed: cfg.seed,
          algorithm: cfg.algorithm,
          dataset: cfg.dataset,
          distribution: cfg.distribution,
          mu: cfg.mu,
          local_epochs: cfg.local_epochs,
          lr: cfg.lr,
          batch_size: cfg.batch_size,
          alpha: cfg.alpha,
          run_id: runId,
          experiment_id: expId,
        });
        round = created.round;
      }

      const waitRes = round.status === 'running' ? await waitForRealRound(round.id) : { status: round.status };
      const [roundRow] = await query(`SELECT * FROM fl_rounds WHERE id = $1`, [round.id]);
      const jobs = await query(
        `SELECT status, attempts, payload FROM jobs WHERE name = 'fl_training' AND (payload->>'round_id') = $1`,
        [round.id]
      );

      const doneJobs = jobs.filter(j => j.status === 'done');
      const failedJobs = jobs.filter(j => j.status === 'failed');
      const retries = jobs.reduce((s, j) => s + Math.max(0, (j.attempts || 1) - 1), 0);

      if (roundRow?.status === 'done') succeededRounds++;

      roundResults.push({
        round_number: r,
        round_id: round.id,
        status: roundRow?.status || waitRes.status,
        accuracy: roundRow?.accuracy ?? null,
        loss: roundRow?.loss ?? null,
        model_version: roundRow?.model_version ?? null,
        total_samples: roundRow?.total_samples ?? null,
        duration_ms: Date.now() - roundStart,
        participating_clients: doneJobs.map(j => j.payload?.client_id).filter(Boolean),
        successful_jobs: doneJobs.length,
        failed_jobs: failedJobs.length,
        retries,
      });
    }

    const finalStatus = succeededRounds === cfg.rounds ? 'done' : (succeededRounds > 0 ? 'partial' : 'failed');
    await query(
      `UPDATE fl_experiments SET status = $1, results = $2, completed_at = now() WHERE id = $3`,
      [finalStatus, JSON.stringify({ rounds: roundResults, succeeded_rounds: succeededRounds, total_rounds: cfg.rounds }), expId]
    );
  } catch (err) {
    console.error(`[experiment] ${expId} failed:`, err.message);
    await query(
      `UPDATE fl_experiments SET status = 'failed', error = $1, results = $2, completed_at = now() WHERE id = $3`,
      [err.message, JSON.stringify({ rounds: roundResults, succeeded_rounds: succeededRounds, total_rounds: cfg.rounds }), expId]
    );
  }
}

async function startMultiRoundExperiment(rawConfig) {
  const cfg = validateExperimentConfig(rawConfig);
  const [exp] = await query(
    `INSERT INTO fl_experiments (name, config, status) VALUES ($1, $2, 'running') RETURNING *`,
    [cfg.name, JSON.stringify(cfg)]
  );
  // Run sequentially in background
  setImmediate(() => executeMultiRoundExperiment(exp.id, cfg));
  return exp;
}

async function getExperiment(id) {
  const [exp] = await query(`SELECT * FROM fl_experiments WHERE id = $1`, [id]);
  return exp || null;
}

async function listExperiments(limit = 30) {
  return query(`SELECT * FROM fl_experiments ORDER BY created_at DESC LIMIT $1`, [limit]);
}

async function recoverInterruptedExperiments() {
  try {
    const running = await query(`SELECT * FROM fl_experiments WHERE status = 'running'`);
    for (const exp of running) {
      const rounds = await query(
        `SELECT * FROM fl_rounds WHERE experiment_id = $1 ORDER BY round_number ASC`,
        [exp.id]
      );
      const totalRounds = exp.config?.rounds || rounds.length || 0;
      const doneRounds = rounds.filter(r => r.status === 'done').length;
      const allTerminal = rounds.length >= totalRounds && rounds.every(r => ['done', 'failed'].includes(r.status));
      const hasRunningRound = rounds.some(r => r.status === 'running');

      if (allTerminal && totalRounds > 0) {
        const finalStatus = doneRounds === totalRounds ? 'done' : (doneRounds > 0 ? 'partial' : 'failed');
        await query(
          `UPDATE fl_experiments SET status = $1, completed_at = now() WHERE id = $2 AND status = 'running'`,
          [finalStatus, exp.id]
        );
        console.log(`[experiment-recovery] Finalized experiment ${exp.id.slice(0, 8)} -> ${finalStatus}`);
      } else if (hasRunningRound && exp.config) {
        console.log(`[experiment-recovery] Resuming active experiment ${exp.id.slice(0, 8)}...`);
        setImmediate(() => executeMultiRoundExperiment(exp.id, exp.config));
      } else {
        await query(
          `UPDATE fl_experiments SET status = 'failed', error = 'Interrupted by API restart before completion', completed_at = now() WHERE id = $1 AND status = 'running'`,
          [exp.id]
        );
        console.log(`[experiment-recovery] Marked orphaned experiment ${exp.id.slice(0, 8)} -> failed (interrupted by restart)`);
      }
    }
  } catch (err) {
    console.error('[experiment-recovery] error:', err.message);
  }
}

module.exports = {
  runExperiment,
  runStrategy,
  runAblation,
  computeSimulatedAccuracy,
  BASE_ACCURACY,
  LAMBDA,
  MAX_ABLATION_RUNS,
  assertAblationCap,
  startMultiRoundExperiment,
  getExperiment,
  listExperiments,
  recoverInterruptedExperiments,
};
