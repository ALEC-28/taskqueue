import React, { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import { orchestraApi } from '../api/client';
import { THEME } from '../theme';
import { Card, StatusBadge, LoadingState, ErrorBanner, EmptyState } from '../components/UI';

export default function AggregationModels() {
  const [rounds, setRounds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async () => {
    try {
      setError(null);
      const data = await orchestraApi.getRounds(30);
      setRounds((data || []).filter(r => r.model_version != null || r.status === 'done'));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  if (loading) return <LoadingState message="Loading global model versions..." />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <ErrorBanner error={error} onRetry={load} />
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <Layers size={16} color={THEME.cyan} />
          <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: THEME.text, margin: 0 }}>
            Global Model Version History (Actual Evaluated Rounds)
          </h3>
        </div>
        {!rounds.length ? (
          <EmptyState title="No evaluated model versions yet" subtitle="Run a round or experiment to generate global model checkpoints." />
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'Outfit', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: `1px solid ${THEME.border}`, color: THEME.muted, fontFamily: 'JetBrains Mono', fontSize: 10 }}>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Model Version</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Round #</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Strategy</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Total Samples</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Global Accuracy</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Global Loss</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {rounds.map(r => (
                <tr key={r.id} style={{ borderBottom: `1px solid ${THEME.border}60`, color: THEME.text }}>
                  <td style={{ padding: '10px 6px', fontFamily: 'JetBrains Mono', color: THEME.cyan, fontWeight: 700 }}>
                    v{r.model_version ?? '—'}
                  </td>
                  <td style={{ padding: '10px 6px' }}>#{r.round_number}</td>
                  <td style={{ padding: '10px 6px' }}>{r.strategy}</td>
                  <td style={{ padding: '10px 6px', fontFamily: 'JetBrains Mono' }}>{r.total_samples ?? '—'}</td>
                  <td style={{ padding: '10px 6px', color: THEME.emerald, fontWeight: 600 }}>
                    {r.accuracy != null ? `${(Number(r.accuracy) * 100).toFixed(2)}%` : '—'}
                  </td>
                  <td style={{ padding: '10px 6px' }}>
                    {r.loss != null ? Number(r.loss).toFixed(4) : '—'}
                  </td>
                  <td style={{ padding: '10px 6px' }}><StatusBadge status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
