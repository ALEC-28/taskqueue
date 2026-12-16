import React, { useState, useEffect, useMemo } from 'react';
import { Sliders, Play, CheckCircle2, XCircle, RotateCcw } from 'lucide-react';
import { ExpandableSection, PageIntro } from './components/UI';

const DEFAULT_WEIGHTS = {
  reliability: 0.35,
  dataset_size: 0.25,
  data_quality: 0.20,
  compute: 0.10,
  network: 0.10,
};

const CRITERIA = [
  { key: 'reliability', label: 'Reliability', desc: 'How consistently has the client performed?' },
  { key: 'dataset_size', label: 'Dataset Size', desc: 'How much training data can the client contribute?' },
  { key: 'data_quality', label: 'Data Quality', desc: 'How suitable is the client\'s data?' },
  { key: 'compute', label: 'Compute', desc: 'How much processing capacity is available?' },
  { key: 'network', label: 'Network', desc: 'How efficiently can the client communicate?' },
];

export default function ClientSelection({ API, C, showToast }) {
  const [strategy, setStrategy] = useState('intelligent');
  const [k, setK] = useState(5);
  const [weights, setWeights] = useState(DEFAULT_WEIGHTS);
  const [appliedWeights, setAppliedWeights] = useState(DEFAULT_WEIGHTS);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  const totalPct = useMemo(
    () => Math.round(Object.values(weights).reduce((s, v) => s + (Number(v) || 0), 0) * 1000) / 10,
    [weights]
  );
  const isValidTotal = Math.abs(totalPct - 100) < 0.05;
  const hasUnsaved = JSON.stringify(weights) !== JSON.stringify(appliedWeights);

  const handleRunSelection = async (overrideWeights = null) => {
    const wToUse = overrideWeights || weights;
    const sum = Object.values(wToUse).reduce((s, v) => s + (Number(v) || 0), 0);
    if (Math.abs(sum - 1.0) > 1e-3) {
      showToast?.(`Total weight must equal 100% (currently ${(sum * 100).toFixed(1)}%)`, 'error');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API}/fl/select-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy, k: parseInt(k, 10), weights: wToUse }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setResult(data);
      setAppliedWeights(wToUse);
      showToast?.(`Selected ${data.k_selected} of ${data.k_requested} clients via ${strategy}`, 'success');
    } catch (e) {
      showToast?.(`Selection error: ${e.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    handleRunSelection(DEFAULT_WEIGHTS);
  }, []);

  const selectStyle = {
    background: C.s2, color: C.text, border: `1px solid ${C.border}`,
    borderRadius: 6, padding: '8px 12px', fontFamily: 'Outfit', fontSize: 13, outline: 'none',
  };

  const selectedList = (result?.all || []).filter(c => c.selected);
  const otherList = (result?.all || []).filter(c => !c.selected);
  const avgScore = selectedList.length
    ? (selectedList.reduce((s, c) => s + (Number(c.score) || 0), 0) / selectedList.length).toFixed(3)
    : '—';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Level 1: Overview & Main Action */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <PageIntro description="Choose which federated learning clients participate in the next round based on reliability, data, compute, and network." />
        <button
          onClick={() => handleRunSelection()}
          disabled={loading || !isValidTotal}
          style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '9px 18px', borderRadius: 6, border: 'none',
            background: isValidTotal ? C.lime : C.border, color: C.bg,
            fontFamily: 'JetBrains Mono', fontSize: 12, fontWeight: 700, cursor: isValidTotal ? 'pointer' : 'not-allowed',
          }}
        >
          <Play size={13} fill={C.bg} /> {loading ? 'Running...' : 'Preview Selection'}
        </button>
      </div>

      {/* Level 1: Selection Summary */}
      {result && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          {[
            ['Strategy', result.strategy.toUpperCase(), C.amber],
            ['Requested (K)', result.k_requested, C.subtle],
            ['Eligible Clients', `${result.eligible_count} / ${result.total_pool}`, C.emerald],
            ['Selected', result.k_selected, C.lime],
            ['Avg Score', avgScore, C.violet],
          ].map(([label, val, color]) => (
            <div key={label} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 10, padding: '14px 16px' }}>
              <div style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, textTransform: 'uppercase' }}>{label}</div>
              <div style={{ fontFamily: 'JetBrains Mono', fontSize: 22, fontWeight: 700, color, marginTop: 4 }}>{val}</div>
            </div>
          ))}
        </div>
      )}

      {/* Level 2: Main Operation (Controls + How We Choose Clients) */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 16 }}>
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 10, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: C.text, margin: 0 }}>Selection Controls</h3>
          <div>
            <label style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted, display: 'block', marginBottom: 6 }}>STRATEGY</label>
            <select value={strategy} onChange={e => setStrategy(e.target.value)} style={{ ...selectStyle, width: '100%' }}>
              <option value="intelligent">Intelligent Multi-Criteria</option>
              <option value="random">Random Selection</option>
              <option value="epsilon_greedy">Epsilon-Greedy (ε=0.1)</option>
            </select>
          </div>
          <div>
            <label style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted, display: 'block', marginBottom: 6 }}>CLIENTS TO SELECT (K)</label>
            <input type="number" min={1} max={30} value={k} onChange={e => setK(e.target.value)} style={{ ...selectStyle, width: '100%', boxSizing: 'border-box' }} />
          </div>
        </div>

        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 10, padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: C.text, margin: 0 }}>How We Choose Clients</h3>
            {strategy === 'random' && (
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.amber }}>
                INFORMATIONAL (Random ignores weights)
              </span>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {CRITERIA.map(c => {
              const pct = ((Number(appliedWeights[c.key]) || 0) * 100).toFixed(0);
              return (
                <div key={c.key}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                    <span style={{ color: C.text, fontWeight: 600 }}>{c.label} <span style={{ color: C.muted, fontWeight: 400 }}>— {c.desc}</span></span>
                    <span style={{ fontFamily: 'JetBrains Mono', color: C.lime, fontWeight: 700 }}>{pct}%</span>
                  </div>
                  <div style={{ height: 6, borderRadius: 999, background: C.s2, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: C.lime }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Level 2: Selected vs Other Eligible Clients */}
      {result && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 10, padding: 18 }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: C.emerald, margin: '0 0 12px' }}>
              Selected Clients ({selectedList.length})
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {selectedList.map(c => (
                <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 8, background: `${C.lime}0d`, border: `1px solid ${C.lime}35` }}>
                  <div>
                    <div style={{ fontFamily: 'JetBrains Mono', fontSize: 12, fontWeight: 700, color: C.text }}>#{c.rank} · {c.id}</div>
                    <div style={{ fontSize: 11, color: C.subtle }}>Reason: {c.reason}</div>
                  </div>
                  <div style={{ textAlign: 'right', fontFamily: 'JetBrains Mono', fontSize: 12 }}>
                    <div style={{ color: C.lime, fontWeight: 700 }}>Score {Number(c.score).toFixed(3)}</div>
                    <div style={{ fontSize: 10, color: C.muted }}>Rel {Number(c.breakdown?.reliability || 0).toFixed(2)} · Data {Number(c.breakdown?.dataset_size || 0).toFixed(2)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 10, padding: 18 }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 15, fontWeight: 600, color: C.subtle, margin: '0 0 12px' }}>
              Other Eligible / Rejected ({otherList.length})
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {otherList.map(c => (
                <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 8, background: C.s2, border: `1px solid ${C.border}` }}>
                  <div>
                    <div style={{ fontFamily: 'JetBrains Mono', fontSize: 12, color: C.subtle }}>#{c.rank} · {c.id}</div>
                    <div style={{ fontSize: 11, color: C.muted }}>{c.reason}</div>
                  </div>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 12, color: C.muted }}>
                    {Number(c.score).toFixed(3)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Level 3: Expandable Advanced Weight Settings */}
      <ExpandableSection title="Advanced Settings — Custom Scoring Weights" subtitle={hasUnsaved ? 'Unsaved changes' : 'Using applied weights'}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ fontFamily: 'JetBrains Mono', fontSize: 12, color: isValidTotal ? C.emerald : C.pink }}>
            Total Weight: <strong>{totalPct.toFixed(1)}%</strong> {!isValidTotal && '(Must equal exactly 100%)'}
          </div>
          <button
            onClick={() => setWeights(DEFAULT_WEIGHTS)}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 6, border: `1px solid ${C.border}`, background: C.s2, color: C.subtle, fontFamily: 'JetBrains Mono', fontSize: 11, cursor: 'pointer' }}
          >
            <RotateCcw size={12} /> Reset to Defaults
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
          {CRITERIA.map(c => (
            <div key={c.key} style={{ padding: 10, borderRadius: 8, background: C.s2, border: `1px solid ${C.border}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                <span style={{ color: C.text }}>{c.label}</span>
                <span style={{ fontFamily: 'JetBrains Mono', color: C.lime }}>{((Number(weights[c.key]) || 0) * 100).toFixed(0)}%</span>
              </div>
              <input
                type="range" min="0" max="1" step="0.05" value={Number(weights[c.key]) || 0}
                onChange={e => setWeights({ ...weights, [c.key]: parseFloat(e.target.value) || 0 })}
                style={{ width: '100%', accentColor: C.lime, cursor: 'pointer' }}
              />
            </div>
          ))}
        </div>
      </ExpandableSection>

      {/* Level 3: Expandable Full Technical Breakdown */}
      {result && (
        <ExpandableSection title="Technical Breakdown — Criterion-Wise Scores" subtitle={`${result.all?.length || 0} clients`}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ borderBottom: `1px solid ${C.border}`, color: C.muted, fontFamily: 'JetBrains Mono', fontSize: 10 }}>
                  {['Rank', 'Decision', 'Client ID', 'Score', 'Reliability', 'Dataset Size', 'Data Quality', 'Compute', 'Network'].map(h => (
                    <th key={h} style={{ textAlign: 'left', padding: '8px 10px 8px 0' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(result.all || []).map(c => (
                  <tr key={c.id} style={{ borderBottom: `1px solid ${C.border}50`, color: C.text }}>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono' }}>#{c.rank}</td>
                    <td style={{ padding: '8px 10px 8px 0', color: c.selected ? C.lime : C.muted, fontFamily: 'JetBrains Mono' }}>{c.selected ? 'SELECTED' : 'REJECTED'}</td>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono' }}>{c.id}</td>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono', fontWeight: 700 }}>{Number(c.score).toFixed(4)}</td>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono' }}>{Number(c.breakdown?.reliability ?? 0).toFixed(4)}</td>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono' }}>{Number(c.breakdown?.dataset_size ?? 0).toFixed(4)}</td>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono' }}>{Number(c.breakdown?.data_quality ?? 0).toFixed(4)}</td>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono' }}>{Number(c.breakdown?.compute ?? 0).toFixed(4)}</td>
                    <td style={{ padding: '8px 10px 8px 0', fontFamily: 'JetBrains Mono' }}>{Number(c.breakdown?.network ?? 0).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ExpandableSection>
      )}
    </div>
  );
}
