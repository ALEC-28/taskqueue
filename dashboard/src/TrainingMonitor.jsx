import React, { useState, useEffect } from 'react';
import {
  Activity, RefreshCw, CheckCircle2, Clock, AlertTriangle, Play,
  TrendingUp, Layers, Cpu, Server, ShieldAlert, ArrowUpRight
} from 'lucide-react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar
} from 'recharts';

export default function TrainingMonitor({ API, C, showToast }) {
  const [rounds, setRounds] = useState([]);
  const [selectedRound, setSelectedRound] = useState(null);
  const [loading, setLoading] = useState(true);
  const [flStatus, setFlStatus] = useState(null);

  const fetchRounds = async () => {
    try {
      const res = await fetch(`${API}/fl/rounds`);
      if (res.ok) {
        const data = await res.json();
        setRounds(data || []);
        if (data.length > 0 && !selectedRound) {
          fetchRoundDetail(data[0].id);
        }
      }
    } catch (e) {
      console.error('Failed to fetch rounds:', e);
    } finally {
      setLoading(false);
    }
  };

  const fetchRoundDetail = async (id) => {
    try {
      const res = await fetch(`${API}/fl/rounds/${id}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedRound(data);
      }
    } catch (e) {
      console.error('Failed to fetch round detail:', e);
    }
  };

  const fetchStatus = async () => {
    try {
      const res = await fetch(`${API}/fl/status`);
      if (res.ok) {
        const data = await res.json();
        setFlStatus(data);
      }
    } catch (e) {
      console.error('Failed to fetch FL status:', e);
    }
  };

  useEffect(() => {
    fetchRounds();
    fetchStatus();
    const iv = setInterval(() => {
      fetchRounds();
      fetchStatus();
      if (selectedRound?.id) fetchRoundDetail(selectedRound.id);
    }, 4000);
    return () => clearInterval(iv);
  }, [selectedRound?.id]);

  const statColor = (s) => s === 'done' ? C.emerald : s === 'running' ? C.lime : s === 'failed' ? C.pink : C.amber;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ── Header ───────────────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ fontFamily: 'Outfit', fontSize: 22, fontWeight: 700, color: C.text, margin: '0 0 4px' }}>
            Live Federated Training Monitor
          </h2>
          <p style={{ fontFamily: 'Outfit', fontSize: 13, color: C.muted, margin: 0 }}>
            Real-time tracking of active FL rounds, participant training jobs, loss/accuracy metrics, and aggregation
          </p>
        </div>
        <button
          onClick={() => { fetchRounds(); fetchStatus(); if (selectedRound) fetchRoundDetail(selectedRound.id); }}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '8px 14px', borderRadius: 8, border: `1px solid ${C.border}`,
            background: C.s1, color: C.subtle, fontFamily: 'Outfit', fontSize: 12, cursor: 'pointer'
          }}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {/* ── System Progress Counters ─────────────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
        {[
          { label: 'Current Round', val: `#${flStatus?.current_round || (rounds.length ? rounds[0].round_number : 1)}`, accent: C.lime },
          { label: 'Active Jobs', val: flStatus?.jobs?.running || 0, accent: C.amber },
          { label: 'Completed Jobs', val: flStatus?.jobs?.done || 0, accent: C.emerald },
          { label: 'Failed / Retrying', val: (flStatus?.jobs?.failed || 0) + (flStatus?.jobs?.retrying || 0), accent: C.pink },
        ].map((item, i) => (
          <div key={i} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 14, padding: '16px 20px' }}>
            <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, textTransform: 'uppercase' }}>{item.label}</span>
            <p style={{ fontFamily: 'Outfit', fontSize: 26, fontWeight: 700, color: item.accent, margin: '4px 0 0' }}>{item.val}</p>
          </div>
        ))}
      </div>

      {/* ── Rounds Table & Live Round Detail ─────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 20 }}>
        {/* Left: Rounds History */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '20px 22px' }}>
          <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: C.text, margin: '0 0 14px' }}>
            Federated Rounds ({rounds.length})
          </h3>

          {loading ? (
            <p style={{ color: C.muted, fontFamily: 'Outfit', fontSize: 13 }}>Loading rounds...</p>
          ) : rounds.length === 0 ? (
            <p style={{ color: C.muted, fontFamily: 'Outfit', fontSize: 13 }}>No FL rounds created yet.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 520, overflowY: 'auto' }}>
              {rounds.map(r => {
                const isSelected = selectedRound?.id === r.id;
                return (
                  <div
                    key={r.id}
                    onClick={() => fetchRoundDetail(r.id)}
                    style={{
                      padding: '12px 14px', borderRadius: 10,
                      background: isSelected ? `${C.lime}10` : C.s2,
                      border: `1px solid ${isSelected ? C.lime + '50' : C.border}`,
                      cursor: 'pointer', transition: 'all 0.15s'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontFamily: 'JetBrains Mono', fontSize: 13, color: C.text, fontWeight: 700 }}>
                        Round #{r.round_number}
                      </span>
                      <span style={{
                        fontSize: 10, padding: '2px 8px', borderRadius: 8,
                        background: `${statColor(r.status)}18`, color: statColor(r.status),
                        border: `1px solid ${statColor(r.status)}40`, fontFamily: 'Outfit', fontWeight: 600
                      }}>
                        {r.status.toUpperCase()}
                      </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontSize: 11, fontFamily: 'Outfit', color: C.muted }}>
                      <span>Strategy: <strong style={{ color: C.subtle }}>{r.strategy}</strong></span>
                      <span>Selected: <strong style={{ color: C.lime }}>{r.clients_selected || r.k}/{r.k}</strong></span>
                      <span>{new Date(r.created_at).toLocaleTimeString()}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Round Participant Execution & Client Status */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '20px 22px' }}>
          <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: C.text, margin: '0 0 14px' }}>
            {selectedRound ? `Round #${selectedRound.round_number} Participant Execution` : 'Select a Round'}
          </h3>

          {selectedRound ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Aggregation Summary Banner */}
              <div style={{ background: C.s2, borderRadius: 12, padding: 14, border: `1px solid ${C.border}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontFamily: 'Outfit', fontSize: 13, color: C.text, fontWeight: 600 }}>
                    Aggregation Status: <strong style={{ color: statColor(selectedRound.status) }}>{selectedRound.status.toUpperCase()}</strong>
                  </span>
                  <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted }}>
                    Started: {selectedRound.started_at ? new Date(selectedRound.started_at).toLocaleTimeString() : 'Pending'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 20, fontSize: 12, fontFamily: 'JetBrains Mono', color: C.subtle }}>
                  <span>Strategy: <strong style={{ color: C.lime }}>{selectedRound.strategy}</strong></span>
                  <span>Cohort Size: <strong style={{ color: C.violet }}>{selectedRound.k} clients</strong></span>
                  <span>Avg Rel: <strong style={{ color: C.emerald }}>{selectedRound.avg_selected_reliability ? Number(selectedRound.avg_selected_reliability).toFixed(3) : '—'}</strong></span>
                </div>
              </div>

              {/* Selected Clients Table */}
              <div>
                <p style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted, textTransform: 'uppercase', marginBottom: 8 }}>
                  Participant Training Jobs & Samples
                </p>
                {selectedRound.clients?.length ? (
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ borderBottom: `1px solid ${C.border}` }}>
                        {['Client ID', 'Samples (n_i)', 'Composite Score', 'Reliability', 'Selection'].map(h => (
                          <th key={h} style={{ textAlign: 'left', padding: '8px 10px 8px 0', color: C.muted, fontSize: 10, fontFamily: 'JetBrains Mono' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {selectedRound.clients.map((c, i) => (
                        <tr key={i} style={{ borderBottom: `1px solid ${C.border}30` }}>
                          <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono', fontSize: 12, color: C.text, fontWeight: 600 }}>
                            {c.client_id}
                          </td>
                          <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono', fontSize: 12, color: C.lime }}>
                            {c.num_samples ? c.num_samples.toLocaleString() : 'Dynamic'}
                          </td>
                          <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono', fontSize: 11, color: C.emerald }}>
                            {c.total_score ? Number(c.total_score).toFixed(3) : '—'}
                          </td>
                          <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono', fontSize: 11, color: C.violet }}>
                            {c.reliability_score ? Number(c.reliability_score).toFixed(3) : '—'}
                          </td>
                          <td style={{ padding: '8px 0' }}>
                            <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 6, background: `${C.lime}15`, color: C.lime, fontWeight: 600 }}>
                              Selected
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p style={{ color: C.muted, fontFamily: 'Outfit', fontSize: 12 }}>No individual client records logged for this round.</p>
                )}
              </div>
            </div>
          ) : (
            <div style={{ padding: '40px 0', textAlign: 'center', color: C.muted, fontFamily: 'Outfit' }}>
              Select a round from the history on the left to inspect its jobs and aggregation.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
