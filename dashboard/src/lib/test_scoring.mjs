import { scoreAndRankClients, normalizeWeights, normalizeRatio, computeRandomBaseline, DEFAULT_WEIGHTS } from './clientScoring.js';
import { parseCSV, validateAndParseClientRows } from './excelUtils.js';
import assert from 'assert';

console.log('--- Testing Scoring & Normalization Engine ---');

// 1. Weight normalization
const w1 = normalizeWeights({ reliability: 0.35, dataset: 0.25, quality: 0.20, compute: 0.10, network: 0.10 });
const sum1 = Object.values(w1).reduce((a, b) => a + b, 0);
assert.strictEqual(Number(sum1.toFixed(4)), 1.0, 'Weights must sum to 1.0');
console.log('✓ Weight normalization sums to 1.0');

// 2. Client Scoring & Relative Normalization
const mockTestClients = [
  { client_id: 'c1', reliability: 0.95, dataset_size: 10000, data_quality: 0.90, compute: 0.80, network: 0.85 },
  { client_id: 'c2', reliability: 0.80, dataset_size: 5000, data_quality: 0.70, compute: 0.60, network: 0.60 },
  { client_id: 'c3', reliability: 0.60, dataset_size: 2500, data_quality: 0.50, compute: 0.40, network: 0.40 },
];

const res = scoreAndRankClients(mockTestClients, DEFAULT_WEIGHTS, 2);
assert.strictEqual(res.rankedClients.length, 3);
assert.strictEqual(res.rankedClients[0].client_id, 'c1', 'Top candidate should be c1');
assert.strictEqual(res.rankedClients[0].selected, true, 'c1 should be selected');
assert.strictEqual(res.rankedClients[1].selected, true, 'c2 should be selected (K=2)');
assert.strictEqual(res.rankedClients[2].selected, false, 'c3 should be dimmed');
assert.strictEqual(res.maxDatasetSize, 10000);
assert.strictEqual(res.rankedClients[0].normalized.dataset_size, 1.0);
assert.strictEqual(res.rankedClients[1].normalized.dataset_size, 0.5);
assert.strictEqual(res.rankedClients[2].normalized.dataset_size, 0.25);
console.log('✓ Dataset relative normalization & Top-K selection validated');

// 3. Contribution Verification
const top = res.rankedClients[0];
const expectedScore = Number((
  top.contributions.reliability +
  top.contributions.dataset +
  top.contributions.quality +
  top.contributions.compute +
  top.contributions.network
).toFixed(4));
assert.strictEqual(top.totalScore, expectedScore, 'Score must equal sum of 5 contributions');
console.log('✓ Contribution breakdown verified');

// 4. Random Baseline Verification
const base = computeRandomBaseline(res.rankedClients, 2);
assert.strictEqual(base.selectedCount, 2);
assert.strictEqual(base.clientIds.length, 2);
console.log('✓ Random baseline calculation verified');

// 5. CSV Parsing and Alias Verification
const testCsv = `client,uptime,samples,quality,cpu,latency_score
node_x,95,5000,88,75,80
node_y,0.80,2500,0.70,0.60,0.65
invalid_node,abc,-10,xx,yy,zz`;

const rows = parseCSV(testCsv);
const parsed = validateAndParseClientRows(rows);
assert.strictEqual(parsed.acceptedCount, 2, '2 valid nodes accepted');
assert.strictEqual(parsed.rejectedCount, 5, 'Invalid node rejected with error reasons');
assert.strictEqual(parsed.clients[0].reliability, 0.95, '95% normalized to 0.95');
assert.strictEqual(parsed.clients[1].reliability, 0.80, '0.80 preserved');
console.log('✓ CSV parser, header alias mapping, and validation verified');

console.log('==================================================');
console.log('ALL CLIENT SCORING & PARSING TESTS PASSED!');
console.log('==================================================');
