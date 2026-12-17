import React, { useEffect, useState } from 'react';
import { orchestraApi } from '../api/client';
import { THEME } from '../theme';
import { Card, StatCard, StatusBadge, TerminalPanel, ExpandableSection, PageIntro, LoadingState, ErrorBanner, EmptyState } from '../components/UI';

export default function ObservabilityPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async () => {
    try {
      setError(null);
      const [health, workers, jobs] = await Promise.all([
        orchestraApi.getHealth(),
        orchestraApi.getWorkers(),
        orchestraApi.getJobs(50),
      ]);
      setData({ health, workers: workers?.online_workers || [], jobs: jobs || [] });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const iv = setInterval(load, 8000);
    const onWs = () => load();
    window.addEventListener('orchestra:ws', onWs);
    return () => {
      clearInterval(iv);
      window.removeEventListener('orchestra:ws', onWs);
    };
  }, []);

  if (loading && !data) return <LoadingState message="Loading system observability..." />;

  const h = data?.health || {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <ErrorBanner error={error} onRetry={load} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
        <StatCard label="API" value={h.api ? 'ONLINE' : 'DOWN'} accent={h.api ? THEME.emerald : THEME.rose} />
        <StatCard label="PostgreSQL" value={h.postgresql ? 'ONLINE' : 'DOWN'} accent={h.postgresql ? THEME.emerald : THEME.rose} />
        <StatCard label="Redis" value={h.redis ? 'ONLINE' : 'DOWN'} accent={h.redis ? THEME.emerald : THEME.rose} />
        <StatCard label="Workers" value={`${data?.workers?.length || 0} Active`} accent={THEME.teal} />
      </div>

      <TerminalPanel title="orchestra-os — worker-pool">
        <div style={{ color: THEME.teal, marginBottom: 6 }}>$ orchestra workers --list</div>
        {!data?.workers?.length ? (
          <div style={{ color: THEME.amber }}>[WARN] No online workers registered in Redis presence.</div>
        ) : (
          data.workers.map((w, i) => (
            <div key={w.worker_id || i} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
              <span>
                <span style={{ color: THEME.emerald }}>[ONLINE]</span>{' '}
                <span>{w.worker_id}</span> ({w.host || 'local'})
              </span>
              <span style={{ color: THEME.subtle }}>queues: {(w.queues || []).join(', ')}</span>
            </div>
          ))
        )}
      </TerminalPanel>

      <Card>
        <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: THEME.text, margin: '0 0 12px' }}>
          Recent Queue Jobs ({data?.jobs?.length || 0})
        </h3>
        {!data?.jobs?.length ? (
          <EmptyState title="No jobs in queue" />
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'Outfit', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: `1px solid ${THEME.border}`, color: THEME.muted, fontFamily: 'JetBrains Mono', fontSize: 10 }}>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Job ID</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Name</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Queue</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Status</th>
                <th style={{ textAlign: 'left', padding: '8px 6px' }}>Attempts</th>
              </tr>
            </thead>
            <tbody>
              {data.jobs.slice(0, 20).map(j => (
                <tr key={j.id} style={{ borderBottom: `1px solid ${THEME.border}60`, color: THEME.text }}>
                  <td style={{ padding: '8px 6px', fontFamily: 'JetBrains Mono', fontSize: 11 }}>{j.id?.slice(0, 8)}…</td>
                  <td style={{ padding: '8px 6px' }}>{j.name}</td>
                  <td style={{ padding: '8px 6px', fontFamily: 'JetBrains Mono', fontSize: 11 }}>{j.queue}</td>
                  <td style={{ padding: '8px 6px' }}><StatusBadge status={j.status} /></td>
                  <td style={{ padding: '8px 6px' }}>{j.attempts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
