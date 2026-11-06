/**
 * Centralized API service for Federated Learning Orchestrator.
 * Handles client selection dispatch for subsequent FL training rounds.
 */

const VITE_FL_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FL_URL) || 'http://localhost:8000';
// Explicitly parse VITE_USE_MOCK as boolean
const RAW_USE_MOCK = typeof import.meta !== 'undefined' ? import.meta.env?.VITE_USE_MOCK : undefined;
const USE_MOCK = RAW_USE_MOCK === undefined || String(RAW_USE_MOCK).toLowerCase() === 'true';

/**
 * Dispatches selected clients for the upcoming FL training round.
 * 
 * @param {Array<string>} clientIds - Array of client_id strings
 * @param {Object} options - Metadata including round number and selection weights
 * @returns {Promise<Object>} Response structure
 */
export async function selectClients(clientIds, options = {}) {
  if (!Array.isArray(clientIds) || clientIds.length === 0) {
    throw new Error('At least one client must be selected.');
  }

  const { round = 1, weights = null } = options;

  if (USE_MOCK) {
    console.log(`[API MOCK] Dispatched ${clientIds.length} clients for Round ${round}:`, clientIds);
    // Simulate brief network delay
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

  // Future production Python Flower/FastAPI backend endpoint
  const url = `${VITE_FL_URL}/fl/select`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_ids: clientIds,
      round,
      weights,
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || errorData.error || `HTTP ${response.status}`);
  }

  return await response.json();
}

