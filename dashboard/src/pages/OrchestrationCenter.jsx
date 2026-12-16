import React, { useState } from 'react';
import { Play, ChevronRight, ChevronLeft, CheckCircle2 } from 'lucide-react';
import { orchestraApi } from '../api/client';
import { THEME } from '../theme';
import { Card, ErrorBanner } from '../components/UI';

const STEPS = [
  'Dataset',
  'Clients & Strategy',
  'Training Params',
  'Aggregation',
  'Distribution',
  'Rounds',
  'Review & Launch',
];

export default function OrchestrationCenter({ showToast, onLaunched }) {
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const [cfg, setCfg] = useState({
    name: '',
    dataset: 'pathmnist',
    k: 3,
    strategy: 'intelligent',
    local_epochs: 1,
    batch_size: 64,
    lr: 0.01,
    algorithm: 'fedavg',
    mu: 0.01,
    distribution: 'non_iid',
    alpha: 0.5,
    rounds: 2,
    fail_prob: 0,
    seed: 101,
  });

  const set = (key, val) => setCfg(prev => ({ ...prev, [key]: val }));

  const handleLaunch = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        ...cfg,
        k: parseInt(cfg.k, 10),
        local_epochs: parseInt(cfg.local_epochs, 10),
        batch_size: parseInt(cfg.batch_size, 10),
        lr: parseFloat(cfg.lr),
        mu: parseFloat(cfg.mu),
        alpha: parseFloat(cfg.alpha),
        rounds: parseInt(cfg.rounds, 10),
        fail_prob: parseFloat(cfg.fail_prob),
        seed: parseInt(cfg.seed, 10),
      };
      const res = await orchestraApi.startExperiment(payload);
      showToast?.(`Experiment launched: ${res.experiment?.id?.slice(0, 8)}`, 'success');
      onLaunched?.(res.experiment);
    } catch (e) {
      setError(e.message);
      showToast?.(`Launch failed: ${e.message}`, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const inputStyle = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px 12px',
    borderRadius: 8,
    background: THEME.surface2,
    border: `1px solid ${THEME.borderLight}`,
    color: THEME.text,
    fontFamily: 'Outfit',
    fontSize: 13,
    outline: 'none',
  };

  const labelStyle = {
    display: 'block',
    fontFamily: 'JetBrains Mono',
    fontSize: 11,
    color: THEME.subtle,
    marginBottom: 6,
    textTransform: 'uppercase',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <ErrorBanner error={error} />

      {/* Stepper */}
      <Card style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {STEPS.map((label, idx) => {
            const active = idx === step;
            const done = idx < step;
            return (
              <button
                key={label}
                onClick={() => setStep(idx)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '7px 12px', borderRadius: 8,
                  border: `1px solid ${active ? THEME.cyan : done ? THEME.emerald + '50' : THEME.border}`,
                  background: active ? `${THEME.cyan}18` : done ? `${THEME.emerald}12` : THEME.surface2,
                  color: active ? THEME.cyan : done ? THEME.emerald : THEME.muted,
                  fontFamily: 'Outfit', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                }}
              >
                {done ? <CheckCircle2 size={13} /> : <span>{idx + 1}.</span>}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Step Content */}
      <Card style={{ minHeight: 240, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 20 }}>
        <div>
          {step === 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div>
                <label style={labelStyle}>Dataset</label>
                <select value={cfg.dataset} onChange={e => set('dataset', e.target.value)} style={inputStyle}>
                  <option value="pathmnist">PathMNIST (28x28 RGB · 9 Tissue Classes · 107,180 samples)</option>
                </select>
              </div>
              <div>
                <label style={labelStyle}>Experiment Name (Optional)</label>
                <input value={cfg.name} onChange={e => set('name', e.target.value)} placeholder="e.g. FedProx Non-IID Baseline" style={inputStyle} />
              </div>
            </div>
          )}

          {step === 1 && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div>
                <label style={labelStyle}>Clients per Round (K)</label>
                <input type="number" min={1} max={30} value={cfg.k} onChange={e => set('k', e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Selection Strategy</label>
                <select value={cfg.strategy} onChange={e => set('strategy', e.target.value)} style={inputStyle}>
                  <option value="intelligent">Intelligent Multi-Criteria Selection</option>
                  <option value="random">Random Selection</option>
                  <option value="epsilon_greedy">Epsilon-Greedy Selection</option>
                </select>
              </div>
            </div>
          )}

          {step === 2 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
              <div>
                <label style={labelStyle}>Local Epochs</label>
                <input type="number" min={1} max={10} value={cfg.local_epochs} onChange={e => set('local_epochs', e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Batch Size</label>
                <input type="number" min={16} max={256} step={16} value={cfg.batch_size} onChange={e => set('batch_size', e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Learning Rate</label>
                <input type="number" min={0.0001} max={0.5} step={0.001} value={cfg.lr} onChange={e => set('lr', e.target.value)} style={inputStyle} />
              </div>
            </div>
          )}

          {step === 3 && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div>
                <label style={labelStyle}>Aggregation Algorithm</label>
                <select value={cfg.algorithm} onChange={e => set('algorithm', e.target.value)} style={inputStyle}>
                  <option value="fedavg">FedAvg (Sample-Weighted Averaging)</option>
                  <option value="fedprox">FedProx (Proximal Regularization)</option>
                </select>
              </div>
              {cfg.algorithm === 'fedprox' && (
                <div>
                  <label style={labelStyle}>FedProx Proximal Term (μ)</label>
                  <input type="number" min={0.001} max={1} step={0.005} value={cfg.mu} onChange={e => set('mu', e.target.value)} style={inputStyle} />
                </div>
              )}
            </div>
          )}

          {step === 4 && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div>
                <label style={labelStyle}>Data Distribution</label>
                <select value={cfg.distribution} onChange={e => set('distribution', e.target.value)} style={inputStyle}>
                  <option value="non_iid">Non-IID (Dirichlet Partitioning)</option>
                  <option value="iid">IID (Uniform Shuffled Partitioning)</option>
                </select>
              </div>
              {cfg.distribution === 'non_iid' && (
                <div>
                  <label style={labelStyle}>Dirichlet Alpha (α)</label>
                  <input type="number" min={0.05} max={10} step={0.05} value={cfg.alpha} onChange={e => set('alpha', e.target.value)} style={inputStyle} />
                </div>
              )}
            </div>
          )}

          {step === 5 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
              <div>
                <label style={labelStyle}>Federated Rounds</label>
                <input type="number" min={1} max={50} value={cfg.rounds} onChange={e => set('rounds', e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Simulated Failure Prob (0–1)</label>
                <input type="number" min={0} max={1} step={0.05} value={cfg.fail_prob} onChange={e => set('fail_prob', e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Reproducibility Seed</label>
                <input type="number" value={cfg.seed} onChange={e => set('seed', e.target.value)} style={inputStyle} />
              </div>
            </div>
          )}

          {step === 6 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              {[
                ['Dataset', cfg.dataset.toUpperCase()],
                ['Rounds', cfg.rounds],
                ['Clients (K)', cfg.k],
                ['Strategy', cfg.strategy],
                ['Algorithm', cfg.algorithm.toUpperCase() + (cfg.algorithm === 'fedprox' ? ` (μ=${cfg.mu})` : '')],
                ['Distribution', cfg.distribution + (cfg.distribution === 'non_iid' ? ` (α=${cfg.alpha})` : '')],
                ['Local Epochs / BS / LR', `${cfg.local_epochs} / ${cfg.batch_size} / ${cfg.lr}`],
                ['Fail Prob / Seed', `${cfg.fail_prob} / ${cfg.seed}`],
              ].map(([k, v]) => (
                <div key={k} style={{ padding: 12, borderRadius: 10, background: THEME.surface2, border: `1px solid ${THEME.border}` }}>
                  <div style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: THEME.muted, textTransform: 'uppercase' }}>{k}</div>
                  <div style={{ fontFamily: 'Outfit', fontSize: 14, fontWeight: 600, color: THEME.text, marginTop: 4 }}>{v}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Navigation Footer */}
        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `1px solid ${THEME.border}`, paddingTop: 16 }}>
          <button
            disabled={step === 0}
            onClick={() => setStep(s => Math.max(0, s - 1))}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 8,
              border: `1px solid ${THEME.border}`, background: THEME.surface2,
              color: step === 0 ? THEME.muted : THEME.text, fontFamily: 'Outfit', fontSize: 13, cursor: step === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            <ChevronLeft size={15} /> Back
          </button>

          {step < STEPS.length - 1 ? (
            <button
              onClick={() => setStep(s => Math.min(STEPS.length - 1, s + 1))}
              style={{
                display: 'flex', alignItems: 'center', gap: 6, padding: '8px 18px', borderRadius: 8,
                border: 'none', background: THEME.blue, color: '#fff', fontFamily: 'Outfit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
              }}
            >
              Next <ChevronRight size={15} />
            </button>
          ) : (
            <button
              disabled={submitting}
              onClick={handleLaunch}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '9px 20px', borderRadius: 8,
                border: 'none', background: THEME.cyan, color: '#06080F', fontFamily: 'Outfit', fontSize: 13, fontWeight: 700, cursor: 'pointer',
              }}
            >
              <Play size={14} fill="#06080F" /> {submitting ? 'Launching...' : 'Launch Experiment'}
            </button>
          )}
        </div>
      </Card>
    </div>
  );
}
