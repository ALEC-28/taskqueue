/**
 * Centralized API service for Federated Learning Orchestrator.
 * Handles client selection dispatch and fetching client list.
 */

const VITE_FL_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FL_URL) || 'http://localhost:8000';
// Explicitly parse VITE_USE_MOCK as boolean
const RAW_USE_MOCK = typeof import.meta !== 'undefined' ? import.meta.env?.VITE_USE_MOCK : undefined;
export const USE_MOCK = RAW_USE_MOCK === undefined || String(RAW_USE_MOCK).toLowerCase() === 'true';
/**
 * Dispatches selected clients for the upcoming FL training round.
 * @param {Array<string>} clientIds - Array of client_id strings
 * @param {Object} options - Metadata including round number and selection weights
 */
export async function selectClients(clientIds, options = {}) {
  if (!Array.isArray(clientIds) || clientIds.length === 0) {
    throw new Error('At least one client must be selected.');
  }

  const { round = 1, weights = null } = options;

  if (USE_MOCK) {
    console.log(`[API MOCK] Dispatched ${clientIds.length} clients for Round ${round}:`, clientIds);
    await new Promise((resolve) => setTimeout(resolve, 400));
    return {
      success: true,
      simulated: true,
      message: `Successfully configured Round ${round} with ${clientIds.length} selected clients.`,
      round,
      selected_count: clientIds.length,
      selected_client_ids: clientIds,
      weights,
      timestamp: new Date().toISOString(),
    };
  }

  // Production endpoint
  const url = `${VITE_FL_URL}/fl/select`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_ids: clientIds, round, weights }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || errorData.error || `HTTP ${response.status}`);
  }
  return await response.json();
}

/**
 * Fetch the list of registered FL clients with live scores.
 * Returns the array expected by the UI scoring utilities.
 */
export async function fetchClients() {
  if (USE_MOCK) {
    // In mock mode the client repository supplies its own data.
    // Returning empty array; real data will be supplied by MockClientRepository.
    return [];
  }

  const url = `${VITE_FL_URL}/fl/clients`;
  const resp = await fetch(url);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.detail || err.error || `Failed to fetch clients (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  // Backend returns rows; ensure it's an array.
  if (!Array.isArray(data)) {
    throw new Error('Unexpected response format from /fl/clients');
  }
  return data;
}
