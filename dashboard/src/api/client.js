export const API_BASE = 'http://localhost:3000';
export const WS_URL = 'ws://localhost:3001';

export async function apiFetch(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data?.error || data?.message || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

export const orchestraApi = {
  getHealth: () => apiFetch('/health'),
  getWorkers: () => apiFetch('/workers'),
  getJobs: (limit = 100) => apiFetch(`/jobs?limit=${limit}`),
  getFlStatus: () => apiFetch('/fl/status'),
  getFlActivity: () => apiFetch('/fl/activity'),
  getClients: () => apiFetch('/fl/clients'),
  getRounds: (limit = 30) => apiFetch(`/fl/rounds?limit=${limit}`),
  getRoundDetail: (id) => apiFetch(`/fl/rounds/${id}`),
  getExperiments: (limit = 30) => apiFetch(`/fl/experiments?limit=${limit}`),
  getExperiment: (id) => apiFetch(`/fl/experiments/${id}`),
  startExperiment: (payload) =>
    apiFetch('/fl/experiments', { method: 'POST', body: JSON.stringify(payload) }),
  selectPreview: (payload) =>
    apiFetch('/fl/select-preview', { method: 'POST', body: JSON.stringify(payload) }),
};
