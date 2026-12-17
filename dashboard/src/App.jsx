import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard, Users, Sliders, Database, PlaySquare,
  Activity, Layers, FlaskConical, Server, Search, Plus, User
} from 'lucide-react';
import { THEME, LEGACY_C } from './theme';
import { API_BASE, WS_URL, orchestraApi, apiFetch } from './api/client';
import OverviewPage from './pages/OverviewPage';
import ClientRegistry from './ClientRegistry';
import ClientSelection from './ClientSelection';
import DatasetExplorer from './DatasetExplorer';
import OrchestrationCenter from './pages/OrchestrationCenter';
import LiveExecution from './pages/LiveExecution';
import AggregationModels from './pages/AggregationModels';
import ExperimentsPage from './pages/ExperimentsPage';
import ObservabilityPage from './pages/ObservabilityPage';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, title: 'System Overview' },
  { id: 'clients', label: 'Client Management', icon: Users, title: 'Client Management' },
  { id: 'selection', label: 'Intelligent Selection', icon: Sliders, title: 'Intelligent Client Selection' },
  { id: 'dataset', label: 'Dataset Explorer', icon: Database, title: 'PathMNIST Dataset Explorer' },
  { id: 'orchestration', label: 'Orchestration Center', icon: PlaySquare, title: 'Orchestration Center' },
  { id: 'live', label: 'Live Execution', icon: Activity, title: 'Live Execution' },
  { id: 'models', label: 'Aggregation & Models', icon: Layers, title: 'Aggregation & Global Models' },
  { id: 'experiments', label: 'Experiments', icon: FlaskConical, title: 'Experiments & Comparison' },
  { id: 'observability', label: 'System Observability', icon: Server, title: 'System Observability' },
];

export default function App() {
  const [activeNav, setActiveNav] = useState('overview');
  const [wsStatus, setWsStatus] = useState('connecting');
  const [activeExperimentId, setActiveExperimentId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState(null);
  const [sysHealth, setSysHealth] = useState({ api: false, fl: false, workers: 0, pg: false, redis: false });

  const showToast = (msg, type = 'info') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const fetchHealth = async () => {
      try {
        const [h, w, ds] = await Promise.all([
          orchestraApi.getHealth().catch(() => null),
          orchestraApi.getWorkers().catch(() => null),
          apiFetch('/fl/dataset-info').catch(() => null),
        ]);
        setSysHealth({
          api: Boolean(h?.api),
          fl: Boolean(ds?.available),
          workers: w?.online_count ?? w?.online_workers?.length ?? 0,
          pg: Boolean(h?.postgresql),
          redis: Boolean(h?.redis),
        });
      } catch {
        // ignore
      }
    };
    fetchHealth();
    const iv = setInterval(fetchHealth, 10000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    let ws;
    let timer;
    const connect = () => {
      try {
        ws = new WebSocket(WS_URL);
        ws.onopen = () => setWsStatus('live');
        ws.onmessage = () => {
          window.dispatchEvent(new CustomEvent('orchestra:ws'));
        };
        ws.onclose = () => {
          setWsStatus('offline');
          timer = setTimeout(connect, 3000);
        };
        ws.onerror = () => setWsStatus('offline');
      } catch {
        setWsStatus('offline');
      }
    };
    connect();
    return () => {
      if (timer) clearTimeout(timer);
      if (ws) ws.close();
    };
  }, []);

  const currentNav = NAV_ITEMS.find(n => n.id === activeNav) || NAV_ITEMS[0];

  return (
    <div className="orchestra-layout" style={{ color: THEME.text }}>
      {/* Top Navigation Bar */}
      <header style={{
        height: 56, position: 'sticky', top: 0, zIndex: 50,
        background: THEME.surface1, borderBottom: `1px solid ${THEME.border}`,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 20px', gap: 16,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontFamily: 'JetBrains Mono', fontSize: 15, fontWeight: 700, letterSpacing: '0.14em', color: THEME.teal }}>
            ORCHESTRA OS
          </span>
          <span style={{ fontSize: 12, color: THEME.muted, borderLeft: `1px solid ${THEME.border}`, paddingLeft: 12 }}>
            Federated Learning Orchestration Platform
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ position: 'relative', width: 220 }}>
            <Search size={13} style={{ position: 'absolute', left: 10, top: 9, color: THEME.muted }} />
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Jump to section..."
              onKeyDown={e => {
                if (e.key === 'Enter' && searchQuery.trim()) {
                  const match = NAV_ITEMS.find(n => n.label.toLowerCase().includes(searchQuery.toLowerCase()));
                  if (match) { setActiveNav(match.id); setSearchQuery(''); }
                }
              }}
              style={{
                width: '100%', padding: '6px 10px 6px 30px', borderRadius: 6,
                background: THEME.surface2, border: `1px solid ${THEME.border}`,
                color: THEME.text, fontFamily: 'JetBrains Mono', fontSize: 11, outline: 'none',
              }}
            />
          </div>

          <button
            onClick={() => setActiveNav('orchestration')}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 6,
              border: `1px solid ${THEME.teal}60`, background: `${THEME.teal}18`, color: THEME.teal,
              fontFamily: 'JetBrains Mono', fontSize: 11, fontWeight: 600, cursor: 'pointer',
            }}
          >
            <Plus size={13} /> New Experiment
          </button>

          <div style={{
            display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 6,
            background: THEME.surface2, border: `1px solid ${THEME.border}`, fontFamily: 'JetBrains Mono', fontSize: 11,
          }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: wsStatus === 'live' ? THEME.emerald : THEME.amber }} />
            <span style={{ color: THEME.subtle }}>WS:{wsStatus.toUpperCase()}</span>
          </div>

          <div style={{
            width: 30, height: 30, borderRadius: 6, background: THEME.surface2, border: `1px solid ${THEME.border}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: THEME.subtle,
          }}>
            <User size={15} />
          </div>
        </div>
      </header>

      <div className="orchestra-body">
        {/* Left Sidebar */}
        <aside className="orchestra-sidebar" style={{
          background: THEME.surface1, borderRight: `1px solid ${THEME.border}`,
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '12px 10px', gap: 10,
        }}>
          <nav style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = activeNav === id;
              return (
                <button
                  key={id}
                  onClick={() => setActiveNav(id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', borderRadius: 6, border: 'none',
                    background: active ? `${THEME.teal}14` : 'transparent',
                    color: active ? THEME.text : THEME.subtle,
                    borderLeft: active ? `2px solid ${THEME.teal}` : '2px solid transparent',
                    fontFamily: 'Outfit', fontSize: 13, fontWeight: active ? 600 : 500,
                    cursor: 'pointer', textAlign: 'left',
                  }}
                >
                  <Icon size={15} color={active ? THEME.teal : THEME.muted} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Quick Actions */}
            <div style={{ padding: 10, borderRadius: 8, background: THEME.surface2, border: `1px solid ${THEME.border}` }}>
              <div style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: THEME.muted, marginBottom: 8 }}>QUICK ACTIONS</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button onClick={() => setActiveNav('orchestration')} style={{ padding: '6px 8px', borderRadius: 5, border: `1px solid ${THEME.border}`, background: THEME.surface1, color: THEME.teal, fontFamily: 'JetBrains Mono', fontSize: 11, cursor: 'pointer', textAlign: 'left' }}>
                  &gt; Run Experiment
                </button>
                <button onClick={() => setActiveNav('experiments')} style={{ padding: '6px 8px', borderRadius: 5, border: `1px solid ${THEME.border}`, background: THEME.surface1, color: THEME.cyan, fontFamily: 'JetBrains Mono', fontSize: 11, cursor: 'pointer', textAlign: 'left' }}>
                  &gt; View Reports
                </button>
              </div>
            </div>

            {/* Compact System Health */}
            <div style={{ padding: 10, borderRadius: 8, background: THEME.surface2, border: `1px solid ${THEME.border}`, fontFamily: 'JetBrains Mono', fontSize: 11 }}>
              <div style={{ fontSize: 10, color: THEME.muted, marginBottom: 6 }}>SYSTEM HEALTH</div>
              {[
                ['API Server', sysHealth.api],
                ['FL Service', sysHealth.fl],
                ['Worker Pool', sysHealth.workers > 0],
                ['PostgreSQL', sysHealth.pg],
                ['Redis', sysHealth.redis],
              ].map(([name, ok]) => (
                <div key={name} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                  <span style={{ color: THEME.subtle }}>{name}</span>
                  <span style={{ color: ok ? THEME.emerald : THEME.rose }}>{ok ? 'OK' : 'DOWN'}</span>
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main style={{ minWidth: 0, width: '100%', padding: '22px 28px', boxSizing: 'border-box' }}>
          <div style={{ marginBottom: 18, paddingBottom: 12, borderBottom: `1px solid ${THEME.border}` }}>
            <div style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: THEME.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              ORCHESTRA OS / {currentNav.label}
            </div>
            <h1 style={{ fontFamily: 'Outfit', fontSize: 22, fontWeight: 700, color: THEME.text, margin: '4px 0 0' }}>
              {currentNav.title}
            </h1>
          </div>

          {activeNav === 'overview' && <OverviewPage onNavigate={setActiveNav} />}
          {activeNav === 'clients' && <ClientRegistry API={API_BASE} C={LEGACY_C} showToast={showToast} />}
          {activeNav === 'selection' && <ClientSelection API={API_BASE} C={LEGACY_C} showToast={showToast} />}
          {activeNav === 'dataset' && <DatasetExplorer API={API_BASE} C={LEGACY_C} showToast={showToast} />}
          {activeNav === 'orchestration' && (
            <OrchestrationCenter
              showToast={showToast}
              onLaunched={(exp) => {
                setActiveExperimentId(exp?.id || null);
                setActiveNav('live');
              }}
            />
          )}
          {activeNav === 'live' && <LiveExecution activeExperimentId={activeExperimentId} />}
          {activeNav === 'models' && <AggregationModels />}
          {activeNav === 'experiments' && <ExperimentsPage />}
          {activeNav === 'observability' && <ObservabilityPage />}
        </main>
      </div>

      {toast && (
        <div style={{
          position: 'fixed', bottom: 20, right: 20, padding: '10px 14px', borderRadius: 8,
          background: THEME.surface2, border: `1px solid ${toast.type === 'error' ? THEME.rose : THEME.teal}`,
          color: THEME.text, fontFamily: 'JetBrains Mono', fontSize: 12, zIndex: 1000,
        }}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}
