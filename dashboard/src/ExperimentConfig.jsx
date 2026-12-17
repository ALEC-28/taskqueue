import React, { useState, useEffect } from 'react';
import {
  Play, RefreshCw, CheckCircle2, AlertTriangle, Layers, Sliders, Database, Activity, Clock
} from 'lucide-react';

export default function ExperimentConfig({ API, C, showToast, onNavigateToMonitor }) {
  const [dataset, setDataset] = useState('PathMNIST');
  const [distribution, setDistribution] = useState('non_iid');
  const [numClients, setNumClients] = useState(10);
  const [selectedK, setSelectedK] = useState(5);
  const [rounds, setRounds] = useState(5);
  const [epochs, setEpochs] = useState(2);
  const [batchSize, setBatchSize] = useState(32);
  const [lr, setLr] = useState(0.001);
  const [algorithm, setAlgorithm] = useState('FedAvg');
  const [strategy, setStrategy] = useState('intelligent');
  const [mu, setMu] = useState(0.01);
  const [seed, setSeed] = useState(42);

  const [loading, setLoading] = useState(false);
  const [launchResult, setLaunchResult] = useState(null);

  const selectStyle = {
    background: C.s2,
    color: C.text,
    border: `1px solid ${C.border}`,
    borderRadius: 8,
    padding: '8px 12px',
    fontFamily: 'Outfit',
    fontSize: 13,
    outline: 'none',
    width: '100%',
    boxSizing: 'border-box'
  };

  const inputStyle = {
    ...selectStyle
  };

  const handleLaunch = async (e) => {
    e.preventDefault();
    setLoading(true);
    setLaunchResult(null);

    // Validation
    if (selectedK > numClients) {
      showToast?.('Selected clients (K) cannot exceed total clients.', 'error');
      setLoading(false);
      return;
    }

    try {
      const payload = {
        round_number: 1,
        k: parseInt(selectedK, 10),
        strategy,
        dataset,
        distribution,
        num_clients: parseInt(numClients, 10),
        epochs: parseInt(epochs, 10),
        batch_size: parseInt(batchSize, 10),
        lr: parseFloat(lr),
        algorithm,
        mu: algorithm === 'FedProx' ? parseFloat(mu) : 0,
        seed: parseInt(seed, 10),
        duration_ms: 1000
      };

      const res = await fetch(`${API}/fl/rounds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      setLaunchResult(data);
      showToast?.(`Experiment launched successfully! Round #1 initialized with ${data.selection?.k_selected || selectedK} clients.`, 'success');
      if (onNavigateToMonitor) onNavigateToMonitor();
    } catch (err) {
      showToast?.(`Failed to launch experiment: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ── Header ───────────────────────────────────────────────────────────── */}
      <div>
        <h2 style={{ fontFamily: 'Outfit', fontSize: 22, fontWeight: 700, color: C.text, margin: '0 0 4px' }}>
          Federated Learning Experiment Configuration
        </h2>
        <p style={{ fontFamily: 'Outfit', fontSize: 13, color: C.muted, margin: 0 }}>
          Configure and launch real federated training rounds on PathMNIST with FedAvg / FedProx and Intelligent Client Selection
        </p>
      </div>

      <form onSubmit={handleLaunch} style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 20 }}>
        {/* Left Column: Core FL & Optimization Parameters */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h3 style={{ fontFamily: 'Outfit', fontSize: 16, fontWeight: 600, color: C.text, margin: 0 }}>
            Federated Training & Algorithm Setup
          </h3>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Dataset</label>
              <select value={dataset} onChange={e => setDataset(e.target.value)} style={selectStyle}>
                <option value="PathMNIST">PathMNIST (MedMNIST v2)</option>
              </select>
            </div>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Data Distribution</label>
              <select value={distribution} onChange={e => setDistribution(e.target.value)} style={selectStyle}>
                <option value="non_iid">Non-IID (Dirichlet α=0.5)</option>
                <option value="iid">IID (Uniform Partitioning)</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Aggregation Algorithm</label>
              <select value={algorithm} onChange={e => setAlgorithm(e.target.value)} style={selectStyle}>
                <option value="FedAvg">FedAvg (Weighted Averaging)</option>
                <option value="FedProx">FedProx (Proximal Regularization)</option>
              </select>
            </div>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Client Selection Strategy</label>
              <select value={strategy} onChange={e => setStrategy(e.target.value)} style={selectStyle}>
                <option value="intelligent">Intelligent (O2 Multi-Criteria)</option>
                <option value="random">Random Selection (Baseline)</option>
              </select>
            </div>
          </div>

          {algorithm === 'FedProx' && (
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>FedProx Proximal Term (μ)</label>
              <input
                type="number" step="0.001" min="0" value={mu}
                onChange={e => setMu(parseFloat(e.target.value) || 0.01)}
                style={inputStyle}
              />
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Total Clients</label>
              <input
                type="number" min="2" max="50" value={numClients}
                onChange={e => setNumClients(parseInt(e.target.value) || 10)}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Selected / Round (K)</label>
              <input
                type="number" min="1" max={numClients} value={selectedK}
                onChange={e => setSelectedK(parseInt(e.target.value) || 5)}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Total Rounds</label>
              <input
                type="number" min="1" max="100" value={rounds}
                onChange={e => setRounds(parseInt(e.target.value) || 5)}
                style={inputStyle}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Local Epochs</label>
              <input
                type="number" min="1" max="20" value={epochs}
                onChange={e => setEpochs(parseInt(e.target.value) || 2)}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Batch Size</label>
              <input
                type="number" min="8" max="256" step="8" value={batchSize}
                onChange={e => setBatchSize(parseInt(e.target.value) || 32)}
                style={inputStyle}
              />
            </div>
            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, display: 'block', marginBottom: 4 }}>Learning Rate</label>
              <input
                type="number" step="0.0001" min="0.00001" max="0.1" value={lr}
                onChange={e => setLr(parseFloat(e.target.value) || 0.001)}
                style={inputStyle}
              />
            </div>
          </div>
        </div>

        {/* Right Column: Pre-flight Summary & Launch Action */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 16, fontWeight: 600, color: C.text, margin: 0 }}>
              Experiment Execution Summary
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, background: C.s2, borderRadius: 12, padding: 14, border: `1px solid ${C.border}` }}>
              {[
                { label: 'Dataset', val: `${dataset} (9 classes, 89,996 train samples)` },
                { label: 'Client Partition', val: `${numClients} clients (${distribution === 'non_iid' ? 'Non-IID Dirichlet' : 'IID'})` },
                { label: 'Selection Cohort', val: `${selectedK} participants selected per round via ${strategy}` },
                { label: 'Aggregation Rule', val: `${algorithm} with sample-weighted averaging (n_i / Σ n_i)` },
                { label: 'Hyperparameters', val: `E=${epochs}, B=${batchSize}, lr=${lr}, Seed=${seed}` },
              ].map((item, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span style={{ color: C.muted, fontFamily: 'Outfit' }}>{item.label}:</span>
                  <span style={{ color: C.lime, fontFamily: 'JetBrains Mono', fontWeight: 600, textAlign: 'right' }}>{item.val}</span>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Random Seed:</span>
              <input
                type="number" value={seed}
                onChange={e => setSeed(parseInt(e.target.value) || 42)}
                style={{ ...selectStyle, width: 80, padding: '4px 8px' }}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                padding: '12px', borderRadius: 10, border: 'none',
                background: loading ? C.s2 : C.lime, color: loading ? C.muted : C.bg,
                fontFamily: 'Outfit', fontSize: 14, fontWeight: 700, cursor: loading ? 'default' : 'pointer',
                transition: 'all 0.15s'
              }}
            >
              <Play size={16} fill={C.bg} /> {loading ? 'Initializing FL Pipeline...' : 'Launch Federated Learning Round'}
            </button>
          </div>

          {launchResult && (
            <div style={{ background: `${C.emerald}10`, border: `1px solid ${C.emerald}40`, borderRadius: 14, padding: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: C.emerald, fontWeight: 700, fontSize: 14 }}>
                <CheckCircle2 size={16} /> Experiment Initialized
              </div>
              <p style={{ fontFamily: 'Outfit', fontSize: 12, color: C.text, margin: '6px 0 0' }}>
                Round #{launchResult.round_number || 1} has enqueued training jobs for {launchResult.selection?.k_selected || selectedK} clients.
              </p>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
