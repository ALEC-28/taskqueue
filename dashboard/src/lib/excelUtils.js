/**
 * Robust CSV and Tabular Data Parser & Exporter for FL Client Datasets.
 * Pure JavaScript with full support for:
 * - Aliased case-insensitive headers
 * - Detailed row-by-row validation
 * - Template generation (.csv)
 * - Ranked results export (.csv format natively readable by Excel & data tools)
 */

export const HEADER_ALIASES = {
  client_id: ['client_id', 'clientid', 'id', 'node_id', 'client', 'node'],
  reliability: ['reliability', 'uptime', 'reliability_score', 'avail', 'availability'],
  dataset_size: ['dataset_size', 'datasetsize', 'samples', 'sample_count', 'data_size', 'size', 'dataset'],
  data_quality: ['data_quality', 'dataquality', 'quality', 'quality_score'],
  compute: ['compute', 'cpu', 'compute_score', 'flops', 'capacity'],
  network: ['network', 'network_score', 'bandwidth', 'latency_score', 'net'],
};

/**
 * Maps arbitrary header names to standard fields using alias dictionary.
 */
export function resolveHeaderField(headerName) {
  if (!headerName || typeof headerName !== 'string') return null;
  const clean = headerName.trim().toLowerCase().replace(/[\s\-_]+/g, '_');

  for (const [standardField, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(clean)) return standardField;
  }
  return null;
}

/**
 * Parses standard CSV text (handling quotes, commas, escapes).
 */
export function parseCSV(text) {
  const lines = [];
  let row = [''];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        row[row.length - 1] += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      row.push('');
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++; // skip CRLF
      }
      lines.push(row);
      row = [''];
    } else {
      row[row.length - 1] += char;
    }
  }
  if (row.length > 1 || row[0] !== '') {
    lines.push(row);
  }

  return lines;
}

/**
 * Validates and converts parsed rows into standardized client objects.
 * Never fails silently; reports exact row errors.
 */
export function validateAndParseClientRows(rows) {
  if (!rows || rows.length < 2) {
    return {
      success: false,
      clients: [],
      errors: [{ row: 0, reason: 'File contains no data rows or header.' }],
      totalRows: 0,
    };
  }

  const rawHeaders = rows[0];
  const headerMap = {};
  rawHeaders.forEach((h, idx) => {
    const field = resolveHeaderField(h);
    if (field) headerMap[field] = idx;
  });

  const requiredFields = ['client_id', 'reliability', 'dataset_size', 'data_quality', 'compute', 'network'];
  const missingHeaders = requiredFields.filter((f) => headerMap[f] === undefined);

  if (missingHeaders.length > 0) {
    return {
      success: false,
      clients: [],
      errors: [
        {
          row: 1,
          reason: `Missing required column headers: ${missingHeaders.join(', ')}. Supported aliases: (e.g. samples -> dataset_size, uptime -> reliability, cpu -> compute)`,
        },
      ],
      totalRows: rows.length - 1,
    };
  }

  const validClients = [];
  const errors = [];
  const seenIds = new Set();

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    // Skip empty lines
    if (!row || row.every((c) => !c || String(c).trim() === '')) {
      continue;
    }

    const rawId = row[headerMap.client_id];
    const client_id = rawId ? String(rawId).trim() : '';

    if (!client_id) {
      errors.push({
        row: r + 1,
        client_id: 'N/A',
        column: 'client_id',
        reason: 'Client ID is missing or empty',
      });
      continue;
    }

    if (seenIds.has(client_id)) {
      errors.push({
        row: r + 1,
        client_id,
        column: 'client_id',
        reason: `Duplicate client ID '${client_id}' in dataset`,
      });
      continue;
    }

    // Parse numeric fields
    const reliabilityRaw = Number(row[headerMap.reliability]);
    const datasetRaw = Number(row[headerMap.dataset_size]);
    const qualityRaw = Number(row[headerMap.data_quality]);
    const computeRaw = Number(row[headerMap.compute]);
    const networkRaw = Number(row[headerMap.network]);

    let rowInvalid = false;

    if (isNaN(reliabilityRaw) || reliabilityRaw < 0) {
      errors.push({
        row: r + 1,
        client_id,
        column: 'reliability',
        reason: `Invalid reliability value '${row[headerMap.reliability]}'. Must be non-negative numeric.`,
      });
      rowInvalid = true;
    }

    if (isNaN(datasetRaw) || datasetRaw < 0) {
      errors.push({
        row: r + 1,
        client_id,
        column: 'dataset_size',
        reason: `Invalid dataset size '${row[headerMap.dataset_size]}'. Must be >= 0.`,
      });
      rowInvalid = true;
    }

    if (isNaN(qualityRaw) || qualityRaw < 0) {
      errors.push({
        row: r + 1,
        client_id,
        column: 'data_quality',
        reason: `Invalid data quality value '${row[headerMap.data_quality]}'. Must be non-negative numeric.`,
      });
      rowInvalid = true;
    }

    if (isNaN(computeRaw) || computeRaw < 0) {
      errors.push({
        row: r + 1,
        client_id,
        column: 'compute',
        reason: `Invalid compute score '${row[headerMap.compute]}'. Must be non-negative numeric.`,
      });
      rowInvalid = true;
    }

    if (isNaN(networkRaw) || networkRaw < 0) {
      errors.push({
        row: r + 1,
        client_id,
        column: 'network',
        reason: `Invalid network score '${row[headerMap.network]}'. Must be non-negative numeric.`,
      });
      rowInvalid = true;
    }

    if (rowInvalid) continue;

    // Normalizing percentage inputs if > 1 (e.g. 85 -> 0.85)
    const normRatio = (val) => (val > 1 && val <= 100 ? Number((val / 100).toFixed(4)) : val);

    validClients.push({
      client_id,
      name: client_id,
      reliability: normRatio(reliabilityRaw),
      dataset_size: datasetRaw,
      data_quality: normRatio(qualityRaw),
      compute: normRatio(computeRaw),
      network: normRatio(networkRaw),
      status: 'active',
      raw_inputs: {
        reliability: reliabilityRaw,
        dataset_size: datasetRaw,
        data_quality: qualityRaw,
        compute: computeRaw,
        network: networkRaw,
      },
    });

    seenIds.add(client_id);
  }

  return {
    success: validClients.length > 0,
    clients: validClients,
    errors,
    totalRows: rows.length - 1,
    acceptedCount: validClients.length,
    rejectedCount: errors.length,
  };
}

/**
 * Downloads a ready-to-use CSV template for FL Client specifications.
 */
export function downloadCSVTemplate() {
  const csvContent =
    'client_id,reliability,dataset_size,data_quality,compute,network\n' +
    'node_alpha_01,0.95,12000,0.92,0.85,0.88\n' +
    'node_beta_02,0.88,8500,0.80,0.90,0.78\n' +
    'node_gamma_03,0.70,16500,0.85,0.60,0.50\n' +
    'node_delta_04,0.99,3400,0.95,0.75,0.92\n' +
    'node_epsilon_05,0.65,22000,0.72,0.82,0.40\n';

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', 'fl_clients_template.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Exports ranked client data including full score breakdown to CSV (Excel compatible).
 */
export function exportRankedClientsToCSV(rankedClients = [], weights = {}) {
  const headers = [
    'Rank',
    'Client ID',
    'Selection Status',
    'Total Score',
    'Raw Reliability',
    'Raw Dataset Size',
    'Raw Quality',
    'Raw Compute',
    'Raw Network',
    'Norm Reliability',
    'Norm Dataset',
    'Norm Quality',
    'Norm Compute',
    'Norm Network',
    'Weight Reliability',
    'Weight Dataset',
    'Weight Quality',
    'Weight Compute',
    'Weight Network',
    'Contrib Reliability',
    'Contrib Dataset',
    'Contrib Quality',
    'Contrib Compute',
    'Contrib Network',
  ];

  const rows = rankedClients.map((c) => [
    c.rank,
    `"${c.client_id}"`,
    c.selected ? 'Selected' : 'Dimmed',
    c.totalScore,
    c.raw?.reliability ?? '',
    c.raw?.dataset_size ?? '',
    c.raw?.data_quality ?? '',
    c.raw?.compute ?? '',
    c.raw?.network ?? '',
    c.normalized?.reliability ?? '',
    c.normalized?.dataset_size ?? '',
    c.normalized?.data_quality ?? '',
    c.normalized?.compute ?? '',
    c.normalized?.network ?? '',
    weights.reliability ?? '',
    weights.dataset ?? '',
    weights.quality ?? '',
    weights.compute ?? '',
    weights.network ?? '',
    c.contributions?.reliability ?? '',
    c.contributions?.dataset ?? '',
    c.contributions?.quality ?? '',
    c.contributions?.compute ?? '',
    c.contributions?.network ?? '',
  ]);

  const csvRows = [headers.join(','), ...rows.map((r) => r.join(','))];
  const csvString = csvRows.join('\n');

  const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', `fl_client_ranking_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

