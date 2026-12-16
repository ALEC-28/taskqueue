import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { orchestraApi } from '../api/client';
import { THEME } from '../theme';
import { Card, StatusBadge, LoadingState, ErrorBanner, EmptyState } from '../components/UI';

export default function LiveExecution({ activeExperimentId }) {
  const [rounds, setRounds] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadRounds = async () => {
    try {
      setError(null);
      const list = await orchestraApi.getRounds(20);
      setRounds(list || []);
      const targetId = selectedId || list?.[0]?.id;
      if (targetId) {
        const d = await orchestraApi.getRoundDetail(targetId);
        setDetail(d);
        if (!selectedId) setSelectedId(targetId);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRounds();
    const iv = setInterval(loadRounds, 4000);
    const onWs = () => loadRounds();
    window.addEventListener('orchestra:ws', onWs);
    return () => {
      clearInterval(iv);
      window.removeEventListener('orchestra:ws', onWs);
    };
  }, [selectedId, activeExperimentId]);

  if (loading && !rounds.length) return <LoadingState message="Loading live execution..." />;

  const jobs = detail?.jobs || [];
  const totalSamples = jobs.filter(j => j.status === 'done').reduce((s, j) => s + Number(j.payload?.num_samples || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <ErrorBanner error={error} onRetry={loadRounds} />

      <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 16 }}>
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 14, fontWeight: 600, color: THEME.text, margin: 0 }}>
              Rounds ({rounds.length})
            </h3>
            <button onClick={loadRounds} style={{ background: 'transparent', border: 'none', color: THEME.subtle, cursor: 'pointer' }}>
              <RefreshCw size={14} />
            </button>
          </div>
          {!rounds.length ? (
            <EmptyState title="No rounds found" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {rounds.map(r => (
                <div
                  key={r.id}
                  onClick={() => setSelectedId(r.id)}
                  style={{
                    padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
                    background: selectedId === r.id ? `${THEME.cyan}14` : THEME.surface2,
                    border: `1px solid ${selectedId === r.id ? THEME.cyan + '50' : THEME.border}`,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontFamily: 'JetBrains Mono', fontSize: 12, fontWeight: 700, color: THEME.text }}>
                      Round #{r.round_number}
                    </span>
                    <StatusBadge status={r.status} />
                  </div>
                  <div style={{ fontFamily: 'Outfit', fontSize: 11, color: THEME.muted, marginTop: 4 }}>
                    {r.strategy} · K={r.k} · {r.accuracy != null ? `Acc ${(Number(r.accuracy) * 100).toFixed(1)}%` : 'Pending eval'}
                    {r.experiment_id ? ` · exp:${r.experiment_id.slice(0, 8)}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          {!detail ? (
            <EmptyState title="Select a round to inspect live execution" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h3 style={{ fontFamily: 'Outfit', fontSize: 16, fontWeight: 700, color: THEME.text, margin: 0 }}>
                    Round #{detail.round_number} Execution
                  </h3>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: THEME.muted, marginTop: 4 }}>
                    ID: {detail.id} · Strategy: {detail.strategy} · Model v{detail.model_version ?? '—'}
                  </div>
                </div>
                <StatusBadge status={detail.status} />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                {[
                  ['Total Samples', totalSamples || detail.total_samples || '—'],
                  ['Global Accuracy', detail.accuracy != null ? `${(Number(detail.accuracy) * 100).toFixed(2)}%` : '—'],
                  ['Global Loss', detail.loss != null ? Number(detail.loss).toFixed(4) : '—'],
                  ['Jobs', `${jobs.filter(j => j.status === 'done').length}/${jobs.length} done`],
                ].map(([k, v]) => (
                  <div key={k} style={{ padding: 10, borderRadius: 8, background: THEME.surface2, border: `1px solid ${THEME.border}` }}>
                    <div style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: THEME.muted }}>{k}</div>
                    <div style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 700, color: THEME.text, marginTop: 2 }}>{v}</div>
                  </div>
                ))}
              </div>

              <div>
                <h4 style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: THEME.muted, textTransform: 'uppercase', margin: '0 0 8px' }}>
                  Training Jobs & Sample Contributions
                </h4>
                {!jobs.length ? (
                  <EmptyState title="No training jobs recorded for this round" />
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'Outfit', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: `1px solid ${THEME.border}`, color: THEME.muted, fontFamily: 'JetBrains Mono', fontSize: 10 }}>
                        <th style={{ textAlign: 'left', padding: '8px 6px' }}>Client</th>
                        <th style={{ textAlign: 'left', padding: '8px 6px' }}>Status</th>
                        <th style={{ textAlign: 'left', padding: '8px 6px' }}>Samples (n_i)</th>
                        <th style={{ textAlign: 'left', padding: '8px 6px' }}>Weight</th>
                        <th style={{ textAlign: 'left', padding: '8px 6px' }}>Train Loss</th>
                        <th style={{ textAlign: 'left', padding: '8px 6px' }}>Train Acc</th>
                      </tr>
                    </thead>
                    <tbody>
                      {jobs.map(j => {
                        const n = Number(j.payload?.num_samples || 0);
                        const w = totalSamples > 0 && j.status === 'done' ? (n / totalSamples).toFixed(4) : '—';
                        return (
                          <tr key={j.id} style={{ borderBottom: `1px solid ${THEME.border}60`, color: THEME.text }}>
                            <td style={{ padding: '8px 6px', fontFamily: 'JetBrains Mono', fontSize: 12 }}>{j.payload?.client_id || '—'}</td>
                            <td style={{ padding: '8px 6px' }}><StatusBadge status={j.status} /></td>
                            <td style={{ padding: '8px 6px' }}>{n || '—'}</td>
                            <td style={{ padding: '8px 6px', fontFamily: 'JetBrains Mono' }}>{w}</td>
                            <td style={{ padding: '8px 6px' }}>{j.payload?.train_loss != null ? Number(j.payload.train_loss).toFixed(4) : '—'}</td>
                            <td style={{ padding: '8px 6px' }}>{j.payload?.train_acc != null ? `${(Number(j.payload.train_acc) * 100).toFixed(2)}%` : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
