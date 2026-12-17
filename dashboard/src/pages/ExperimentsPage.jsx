import React, { useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { orchestraApi } from '../api/client';
import { THEME } from '../theme';
import { Card, StatusBadge, LoadingState, ErrorBanner, EmptyState } from '../components/UI';

export default function ExperimentsPage() {
  const [experiments, setExperiments] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async () => {
    try {
      setError(null);
      const res = await orchestraApi.getExperiments(30);
      const list = res?.experiments || [];
      setExperiments(list);
      if (list.length > 0 && !selected) {
        setSelected(list[0]);
      } else if (selected) {
        const fresh = list.find(e => e.id === selected.id);
        if (fresh) setSelected(fresh);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const iv = setInterval(load, 5000);
    return () => clearInterval(iv);
  }, []);

  if (loading && !experiments.length) return <LoadingState message="Loading experiments..." />;

  const rounds = selected?.results?.rounds || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <ErrorBanner error={error} onRetry={load} />

      <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 16 }}>
        <Card style={{ maxHeight: 580, overflowY: 'auto' }}>
          <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: THEME.text, margin: '0 0 12px' }}>
            Experiment History ({experiments.length})
          </h3>
          {!experiments.length ? (
            <EmptyState title="No experiments recorded" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {experiments.map(exp => (
                <div
                  key={exp.id}
                  onClick={() => setSelected(exp)}
                  style={{
                    padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
                    background: selected?.id === exp.id ? `${THEME.violet}18` : THEME.surface2,
                    border: `1px solid ${selected?.id === exp.id ? THEME.violet + '60' : THEME.border}`,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontFamily: 'Outfit', fontSize: 13, fontWeight: 600, color: THEME.text }}>{exp.name}</span>
                    <StatusBadge status={exp.status} />
                  </div>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: THEME.muted, marginTop: 4 }}>
                    {exp.config?.algorithm?.toUpperCase()} · {exp.config?.strategy} · {exp.config?.distribution}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          {!selected ? (
            <EmptyState title="Select an experiment" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h3 style={{ fontFamily: 'Outfit', fontSize: 17, fontWeight: 700, color: THEME.text, margin: 0 }}>{selected.name}</h3>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: THEME.muted, marginTop: 4 }}>
                    ID: {selected.id} · K={selected.config?.k} · Rounds={selected.config?.rounds}
                  </div>
                </div>
                <StatusBadge status={selected.status} />
              </div>

              {rounds.length > 0 && (
                <div style={{ height: 220 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={rounds.map(r => ({
                      round: `R${r.round_number}`,
                      accuracy: r.accuracy != null ? Number((r.accuracy * 100).toFixed(2)) : null,
                      loss: r.loss != null ? Number(r.loss.toFixed(4)) : null,
                    }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke={THEME.border} />
                      <XAxis dataKey="round" stroke={THEME.muted} fontSize={11} />
                      <YAxis stroke={THEME.muted} fontSize={11} />
                      <Tooltip contentStyle={{ background: THEME.surface2, border: `1px solid ${THEME.border}`, borderRadius: 8 }} />
                      <Legend />
                      <Line type="monotone" dataKey="accuracy" name="Accuracy (%)" stroke={THEME.emerald} strokeWidth={2} />
                      <Line type="monotone" dataKey="loss" name="Loss" stroke={THEME.rose} strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}

              {!rounds.length ? (
                <EmptyState title="No round metrics recorded yet" subtitle={selected.error || 'Experiment is running or failed before completing a round.'} />
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'Outfit', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: `1px solid ${THEME.border}`, color: THEME.muted, fontFamily: 'JetBrains Mono', fontSize: 10 }}>
                      <th style={{ textAlign: 'left', padding: '8px 6px' }}>Round</th>
                      <th style={{ textAlign: 'left', padding: '8px 6px' }}>Status</th>
                      <th style={{ textAlign: 'left', padding: '8px 6px' }}>Accuracy</th>
                      <th style={{ textAlign: 'left', padding: '8px 6px' }}>Loss</th>
                      <th style={{ textAlign: 'left', padding: '8px 6px' }}>Samples</th>
                      <th style={{ textAlign: 'left', padding: '8px 6px' }}>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rounds.map(r => (
                      <tr key={r.round_number} style={{ borderBottom: `1px solid ${THEME.border}60`, color: THEME.text }}>
                        <td style={{ padding: '8px 6px', fontFamily: 'JetBrains Mono' }}>#{r.round_number}</td>
                        <td style={{ padding: '8px 6px' }}><StatusBadge status={r.status} /></td>
                        <td style={{ padding: '8px 6px', color: THEME.emerald }}>{r.accuracy != null ? `${(r.accuracy * 100).toFixed(2)}%` : '—'}</td>
                        <td style={{ padding: '8px 6px' }}>{r.loss != null ? r.loss.toFixed(4) : '—'}</td>
                        <td style={{ padding: '8px 6px' }}>{r.total_samples ?? '—'}</td>
                        <td style={{ padding: '8px 6px', fontFamily: 'JetBrains Mono' }}>{r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
