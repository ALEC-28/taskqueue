/**
 * Client Scoring Engine for Intelligent Client Selection in Federated Learning
 * 
 * Default Formula:
 * Score = 0.35 * Reliability + 0.25 * Dataset + 0.20 * Quality + 0.10 * Compute + 0.10 * Network
 */

export const DEFAULT_WEIGHTS = {
  reliability: 0.35,
  dataset: 0.25,
  quality: 0.20,
  compute: 0.10,
  network: 0.10,
};

export const ABLATION_PRESETS = {
  reliability_heavy: {
    name: 'Reliability-heavy',
    description: 'Prioritizes robust clients with low failure and drop rates',
    weights: {
      reliability: 0.60,
      dataset: 0.15,
      quality: 0.15,
      compute: 0.05,
      network: 0.05,
    },
  },
  dataset_heavy: {
    name: 'Dataset-heavy',
    description: 'Prioritizes large datasets for maximum statistical mass',
    weights: {
      reliability: 0.15,
      dataset: 0.60,
      quality: 0.15,
      compute: 0.05,
      network: 0.05,
    },
  },
  equal_weights: {
    name: 'Equal weights',
    description: 'Balanced 20% distribution across all 5 dimensions',
    weights: {
      reliability: 0.20,
      dataset: 0.20,
      quality: 0.20,
      compute: 0.20,
      network: 0.20,
    },
  },
};

/**
 * Normalizes input weights so they sum to exactly 1.0 (100%).
 * Handles edge cases, zero sum, and negative weights.
 */
export function normalizeWeights(weights) {
  const keys = ['reliability', 'dataset', 'quality', 'compute', 'network'];
  const sanitized = {};
  let total = 0;

  for (const k of keys) {
    const val = Number(weights?.[k]);
    sanitized[k] = isNaN(val) || val < 0 ? 0 : val;
    total += sanitized[k];
  }

  if (total <= 0) {
    return { ...DEFAULT_WEIGHTS };
  }

  const normalized = {};
  for (const k of keys) {
    normalized[k] = Number((sanitized[k] / total).toFixed(4));
  }

  // Ensure exact sum of 1.0 by assigning any rounding difference to the largest weight
  const currentSum = Object.values(normalized).reduce((a, b) => a + b, 0);
  const diff = Number((1.0 - currentSum).toFixed(4));
  if (diff !== 0) {
    let maxKey = 'reliability';
    for (const k of keys) {
      if (normalized[k] > normalized[maxKey]) maxKey = k;
    }
    normalized[maxKey] = Number((normalized[maxKey] + diff).toFixed(4));
  }

  return normalized;
}

/**
 * Normalizes 0-100 percentage values or preserves already 0-1 decimals.
 */
export function normalizeRatio(val) {
  const num = Number(val);
  if (isNaN(num) || num <= 0) return 0;
  if (num > 1.0 && num <= 100) return Number((num / 100).toFixed(4));
  if (num > 100) return 1.0;
  return Number(num.toFixed(4));
}

/**
 * Normalizes raw clients, computes contributions and total scores,
 * sorts descending by total score, and marks Top-K as selected.
 * 
 * @param {Array} clients - Array of client objects
 * @param {Object} rawWeights - Object with reliability, dataset, quality, compute, network weights
 * @param {number} k - Number of top clients to select
 * @returns {Object} { rankedClients, normalizedWeights, maxDatasetSize, selectionSummary }
 */
export function scoreAndRankClients(clients = [], rawWeights = DEFAULT_WEIGHTS, k = 5) {
  if (!Array.isArray(clients) || clients.length === 0) {
    return {
      rankedClients: [],
      normalizedWeights: normalizeWeights(rawWeights),
      maxDatasetSize: 0,
      selectionSummary: {
        totalClients: 0,
        selectedCount: 0,
        k: 0,
        avgReliability: 0,
        avgScore: 0,
      },
    };
  }

  const normalizedWeights = normalizeWeights(rawWeights);

  // 1. Find max dataset size across the active client pool for relative normalization
  let maxDatasetSize = 0;
  for (const c of clients) {
    const ds = Number(c.dataset_size);
    if (!isNaN(ds) && ds > maxDatasetSize) {
      maxDatasetSize = ds;
    }
  }
  if (maxDatasetSize <= 0) maxDatasetSize = 1;

  // 2. Compute individual contributions and scores
  const scored = clients.map((c) => {
    const rawReliability = Number(c.reliability ?? 0);
    const rawDataset = Number(c.dataset_size ?? 0);
    const rawQuality = Number(c.data_quality ?? 0);
    const rawCompute = Number(c.compute ?? 0);
    const rawNetwork = Number(c.network ?? 0);

    const normReliability = normalizeRatio(rawReliability);
    const normDataset = Number(Math.min(1.0, Math.max(0, rawDataset / maxDatasetSize)).toFixed(4));
    const normQuality = normalizeRatio(rawQuality);
    const normCompute = normalizeRatio(rawCompute);
    const normNetwork = normalizeRatio(rawNetwork);

    const contribReliability = Number((normReliability * normalizedWeights.reliability).toFixed(4));
    const contribDataset = Number((normDataset * normalizedWeights.dataset).toFixed(4));
    const contribQuality = Number((normQuality * normalizedWeights.quality).toFixed(4));
    const contribCompute = Number((normCompute * normalizedWeights.compute).toFixed(4));
    const contribNetwork = Number((normNetwork * normalizedWeights.network).toFixed(4));

    const totalScore = Number(
      (contribReliability + contribDataset + contribQuality + contribCompute + contribNetwork).toFixed(4)
    );

    return {
      client_id: c.client_id || `client_${Math.random().toString(36).slice(2, 7)}`,
      name: c.name || c.client_id,
      status: c.status || 'available',
      raw: {
        reliability: rawReliability,
        dataset_size: rawDataset,
        data_quality: rawQuality,
        compute: rawCompute,
        network: rawNetwork,
      },
      normalized: {
        reliability: normReliability,
        dataset_size: normDataset,
        data_quality: normQuality,
        compute: normCompute,
        network: normNetwork,
      },
      contributions: {
        reliability: contribReliability,
        dataset: contribDataset,
        quality: contribQuality,
        compute: contribCompute,
        network: contribNetwork,
      },
      totalScore,
    };
  });

  // 3. Rank descending by totalScore
  scored.sort((a, b) => b.totalScore - a.totalScore);

  // 4. Mark Top-K as selected
  const safeK = Math.max(1, Math.min(Number(k) || 1, scored.length));
  const rankedClients = scored.map((client, index) => ({
    ...client,
    rank: index + 1,
    selected: index < safeK,
  }));

  // 5. Calculate selection summary
  const selectedClients = rankedClients.filter((c) => c.selected);
  const avgReliability =
    selectedClients.length > 0
      ? Number(
          (
            selectedClients.reduce((sum, c) => sum + c.normalized.reliability, 0) /
            selectedClients.length
          ).toFixed(4)
        )
      : 0;

  const avgScore =
    selectedClients.length > 0
      ? Number(
          (
            selectedClients.reduce((sum, c) => sum + c.totalScore, 0) /
            selectedClients.length
          ).toFixed(4)
        )
      : 0;

  return {
    rankedClients,
    normalizedWeights,
    maxDatasetSize,
    selectionSummary: {
      totalClients: rankedClients.length,
      selectedCount: selectedClients.length,
      k: safeK,
      avgReliability,
      avgScore,
    },
  };
}

/**
 * Computes a random baseline selection for comparison.
 * Randomly picks K distinct clients from the pool.
 */
export function computeRandomBaseline(rankedClients = [], k = 5, seed = null) {
  if (!rankedClients || rankedClients.length === 0) {
    return {
      selectedCount: 0,
      avgReliability: 0,
      avgScore: 0,
      clientIds: [],
    };
  }

  const safeK = Math.max(1, Math.min(Number(k) || 1, rankedClients.length));
  // Shuffle array using Fisher-Yates
  const indices = rankedClients.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const chosenIndices = indices.slice(0, safeK);
  const chosenClients = chosenIndices.map((i) => rankedClients[i]);

  const avgReliability = Number(
    (
      chosenClients.reduce((sum, c) => sum + c.normalized.reliability, 0) /
      chosenClients.length
    ).toFixed(4)
  );

  const avgScore = Number(
    (
      chosenClients.reduce((sum, c) => sum + c.totalScore, 0) /
      chosenClients.length
    ).toFixed(4)
  );

  return {
    selectedCount: chosenClients.length,
    avgReliability,
    avgScore,
    clientIds: chosenClients.map((c) => c.client_id),
  };
}

