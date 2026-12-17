import React, { useEffect, useState } from 'react';
import { Users, Server, Activity, TrendingUp, AlertTriangle, Terminal } from 'lucide-react';
import { orchestraApi, apiFetch } from '../api/client';
import { THEME } from '../theme';
import { Card, StatCard, StatusBadge, TerminalPanel, LoadingState, ErrorBanner, EmptyState } from '../components/UI';

export default function OverviewPage({ onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async () => {
    try {
      setError(null);
      const [health, flStatus, rounds, expRes, activity, workers, dsInfo] = await Promise.all([
        orchestraApi.getHealth(),
        orchestraApi.getFlStatus(),
        orchestraApi.getRounds(10),
        orchestraApi.getExperiments(10),
        orchestraApi.getFlActivity(),
        orchestraApi.getWorkers(),
        apiFetch('/fl/dataset-info').catch(() => null),
      ]);
      setData({
        health,
        flStatus,
        rounds: rounds || [],
        experiments: expRes?.experiments || [],
        activity: activity || [],
        workers: workers?.online_workers || [],
        flServiceOnline: Boolean(dsInfo?.available),
      });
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

  if (loading && !data) return <LoadingState message="Initializing ORCHESTRA OS telemetry..." />;

  const clients = data?.flStatus?.clients || {};
  const activeClients = (clients.active || 0) + (clients.available || 0);
  const latestExp = data?.experiments?.[0] || null;
  const latestDoneRound = (data?.rounds || []).find(r => r.status === 'done' && r.accuracy != null);
  const alerts = (data?.activity || []).filter(a => a.status === 'failed' || a.status === 'retrying').slice(0, 5);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <ErrorBanner error={error} onRetry={load} />

      {/* 4 KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
        <StatCard
          label="Active Clients"
          value={activeClients}
          sub={`${clients.busy || 0} busy · ${clients.offline || 0} offline · ${clients.unhealthy || 0} unhealthy`}
          accent={THEME.teal}
          icon={Users}
        />
        <StatCard
          label="Online Workers"
          value={data?.workers?.length || 0}
          sub={`Redis: ${data?.health?.redis ? 'Connected' : 'Down'} · Pending: ${data?.flStatus?.jobs?.pending || 0}`}
          accent={THEME.cyan}
          icon={Server}
        />
        <StatCard
          label="Current FL Round"
          value={`#${data?.flStatus?.current_round || 1}`}
          sub={`${(data?.rounds || []).filter(r => r.status === 'running').length} running · ${data?.rounds?.length || 0} recent`}
          accent={THEME.violet}
          icon={Activity}
        />
        <StatCard
          label="Global Model Accuracy"
          value={latestDoneRound?.accuracy != null ? `${(Number(latestDoneRound.accuracy) * 100).toFixed(2)}%` : '—'}
          sub={latestDoneRound?.loss != null ? `Loss ${Number(latestDoneRound.loss).toFixed(4)} · v${latestDoneRound.model_version ?? '?'}` : 'No evaluated round'}
          accent={THEME.emerald}
          icon={TrendingUp}
        />
      </div>

      {/* Main Grid: Recent Activity + Terminal Status */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 16 }}>
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 14, fontWeight: 600, color: THEME.text, margin: 0 }}>
              Recent Activity
            </h3>
            <button
              onClick={() => onNavigate?.('observability')}
              style={{
                background: 'transparent', border: 'none', padding: 0,
                fontFamily: 'JetBrains Mono', fontSize: 11, color: THEME.teal, cursor: 'pointer',
              }}
            >
              View All →
            </button>
          </div>
          {!data?.activity?.length ? (
            <EmptyState title="No recent activity" />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${THEME.border}`, color: THEME.muted, fontFamily: 'JetBrains Mono', fontSize: 10 }}>
                    <th style={{ textAlign: 'left', padding: '6px 8px' }}>TIME</th>
                    <th style={{ textAlign: 'left', padding: '6px 8px' }}>EVENT</th>
                    <th style={{ textAlign: 'left', padding: '6px 8px' }}>SOURCE</th>
                    <th style={{ textAlign: 'left', padding: '6px 8px' }}>STATUS</th>
                  </tr>
                </thead>
                <tbody>
                  {data.activity.slice(0, 6).map(ev => (
                    <tr key={ev.id} style={{ borderBottom: `1px solid ${THEME.border}60`, color: THEME.text }}>
                      <td style={{ padding: '7px 8px', fontFamily: 'JetBrains Mono', fontSize: 11, color: THEME.muted }}>
                        {ev.updated_at ? new Date(ev.updated_at).toLocaleTimeString() : '—'}
                      </td>
                      <td style={{ padding: '7px 8px', fontFamily: 'JetBrains Mono', fontSize: 11 }}>{ev.name}</td>
                      <td style={{ padding: '7px 8px', fontFamily: 'JetBrains Mono', fontSize: 11, color: THEME.cyan }}>
                        {ev.payload?.client_id || ev.queue || 'system'}
                      </td>
                      <td style={{ padding: '7px 8px' }}><StatusBadge status={ev.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <TerminalPanel title="orchestra-os — service-health">
          <div style={{ color: THEME.teal, marginBottom: 8 }}>$ orchestra status --all</div>
          {[
            ['API Server', data?.health?.api ? 'online' : 'offline'],
            ['FL Service', data?.flServiceOnline ? 'online' : 'offline'],
            ['Worker Pool', `${data?.workers?.length || 0} online`],
            ['PostgreSQL', data?.health?.postgresql ? 'online' : 'offline'],
            ['Redis', data?.health?.redis ? 'online' : 'offline'],
          ].map(([svc, st]) => {
            const ok = st === 'online' || (svc === 'Worker Pool' && (data?.workers?.length || 0) > 0);
            return (
              <div key={svc} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                <span>
                  <span style={{ color: ok ? THEME.emerald : THEME.rose }}>[{ok ? 'OK' : 'WARN'}]</span>{' '}
                  <span style={{ color: THEME.text }}>{svc}</span>
                </span>
                <span style={{ color: ok ? THEME.subtle : THEME.amber }}>{st}</span>
              </div>
            );
          })}
        </TerminalPanel>
      </div>

      {/* Bottom Grid: Current Experiment + Alerts */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 16 }}>
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 14, fontWeight: 600, color: THEME.text, margin: 0 }}>
              Current / Latest Experiment
            </h3>
            {latestExp && <StatusBadge status={latestExp.status} />}
          </div>
          {!latestExp ? (
            <EmptyState title="No experiments recorded" subtitle="Launch an experiment from Orchestration Center." />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              {[
                ['Experiment ID', latestExp.id?.slice(0, 12) + '…'],
                ['Aggregation', latestExp.config?.algorithm?.toUpperCase() || '—'],
                ['Dataset', latestExp.config?.dataset?.toUpperCase() || 'PATHMNIST'],
                ['Clients (K)', latestExp.config?.k ?? '—'],
                ['Rounds', `${latestExp.results?.succeeded_rounds ?? latestExp.results?.rounds?.length ?? 0} / ${latestExp.config?.rounds ?? '—'}`],
                ['Strategy', latestExp.config?.strategy || '—'],
              ].map(([k, v]) => (
                <div key={k} style={{ padding: 10, borderRadius: 6, background: THEME.surface2, border: `1px solid ${THEME.border}` }}>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: THEME.muted }}>{k}</div>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 12, fontWeight: 600, color: THEME.text, marginTop: 3 }}>{v}</div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <AlertTriangle size={14} color={alerts.length ? THEME.amber : THEME.emerald} />
            <h3 style={{ fontFamily: 'Outfit', fontSize: 14, fontWeight: 600, color: THEME.text, margin: 0 }}>
              System Alerts
            </h3>
          </div>
          {!alerts.length ? (
            <div style={{ padding: 16, borderRadius: 8, background: THEME.surface2, border: `1px solid ${THEME.border}`, fontFamily: 'JetBrains Mono', fontSize: 12, color: THEME.emerald }}>
              No active job failures or retry alerts.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {alerts.map(a => (
                <div key={a.id} style={{ padding: '8px 10px', borderRadius: 6, background: `${THEME.rose}10`, border: `1px solid ${THEME.rose}30`, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'JetBrains Mono', fontSize: 11 }}>
                    <span style={{ color: THEME.rose }}>{a.name} ({a.payload?.client_id || 'job'})</span>
                    <StatusBadge status={a.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
