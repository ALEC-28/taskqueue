import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, Legend
} from 'recharts';
import {
  DEFAULT_WEIGHTS,
  ABLATION_PRESETS,
  normalizeWeights,
  scoreAndRankClients,
  computeRandomBaseline
} from './lib/clientScoring';
import { clientRepository } from './lib/repositories/clientRepository';
import { parseCSV, validateAndParseClientRows, downloadCSVTemplate, exportRankedClientsToCSV } from './lib/excelUtils';
import { selectClients, fetchClients, USE_MOCK } from './lib/api';
import './flTheme.css';

export default function FLClients({ onToast }) {
  // ── States ──────────────────────────────────────────────────────────
  const [clients, setClients] = useState([]);
  const [weights, setWeights] = useState({ ...DEFAULT_WEIGHTS });
  const [k, setK] = useState(5);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('score_desc');
  const [flRound, setFlRound] = useState(1);
  const [loading, setLoading] = useState(true);
  const [dispatching, setDispatching] = useState(false);
  const [validationReport, setValidationReport] = useState(null);
  const [activeTab, setActiveTab] = useState('ranking'); // 'ranking', 'ablation', 'upload'
  const fileInputRef = useRef(null);

  // Random baseline state
  const [baselineSeed, setBaselineSeed] = useState(1);

  // ── Load Initial Clients ────────────────────────────────────────────
  useEffect(() => {
    async function init() {
      try {
        setLoading(true);
        let data;
        if (USE_MOCK) {
          data = await clientRepository.getClients();
        } else {
          data = await fetchClients();
        }
        setClients(data);
      } catch (err) {
        onToast?.(`Failed to load clients: ${err.message}`, 'error');
      } finally {
        setLoading(false);
      }
    }
    init();
  }, []);

  // ── Score & Rank Clients ────────────────────────────────────────────
  const scoringResult = useMemo(() => {
    return scoreAndRankClients(clients, weights, k);
  }, [clients, weights, k]);

  const { rankedClients, normalizedWeights, selectionSummary } = scoringResult;

  // ── Filter & Sort Ranked Clients for Table ──────────────────────────
  const displayClients = useMemo(() => {
    let list = [...rankedClients];

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        c => c.client_id.toLowerCase().includes(q) || (c.name && c.name.toLowerCase().includes(q))
      );
    }

    if (sortBy === 'score_desc') list.sort((a, b) => b.totalScore - a.totalScore);
    else if (sortBy === 'score_asc') list.sort((a, b) => a.totalScore - b.totalScore);
    else if (sortBy === 'reliability_desc') list.sort((a, b) => b.normalized.reliability - a.normalized.reliability);
    else if (sortBy === 'dataset_desc') list.sort((a, b) => b.raw.dataset_size - a.raw.dataset_size);
    else if (sortBy === 'quality_desc') list.sort((a, b) => b.normalized.data_quality - a.normalized.data_quality);

    return list;
  }, [rankedClients, search, sortBy]);

  // ── Random Baseline Comparison ──────────────────────────────────────
  const baseline = useMemo(() => {
    // re-calculate when baselineSeed or scoringResult changes
    if (baselineSeed) {
      return computeRandomBaseline(rankedClients, k);
    }
    return computeRandomBaseline(rankedClients, k);
  }, [rankedClients, k, baselineSeed]);

  const reliabilityDiff = Number(
    (selectionSummary.avgReliability - baseline.avgReliability).toFixed(4)
  );

  // ── Ablation Study Comparison ───────────────────────────────────────
  const ablationData = useMemo(() => {
    return Object.entries(ABLATION_PRESETS).map(([key, preset]) => {
      const res = scoreAndRankClients(clients, preset.weights, k);
      return {
        name: preset.name,
        avgScore: Number((res.selectionSummary.avgScore * 100).toFixed(1)),
        avgReliability: Number((res.selectionSummary.avgReliability * 100).toFixed(1)),
        topClient: res.rankedClients[0]?.client_id || 'None',
      };
    });
  }, [clients, k]);

  // ── Weight Slider Handlers ──────────────────────────────────────────
  function handleWeightChange(dimension, rawValue) {
    const val = Math.max(0, parseFloat(rawValue) || 0);
    const updated = { ...weights, [dimension]: val };
    // Check if total is zero
    const total = Object.values(updated).reduce((a, b) => a + b, 0);
    if (total <= 0) {
      onToast?.('Total weights cannot be zero.', 'error');
      return;
    }
    setWeights(normalizeWeights(updated));
  }

  function handleResetWeights() {
    setWeights({ ...DEFAULT_WEIGHTS });
    onToast?.('Scoring weights reset to default.', 'info');
  }

  // ── File Upload Handlers ────────────────────────────────────────────
  async function processUploadedText(text) {
    try {
      const rows = parseCSV(text);
      const res = validateAndParseClientRows(rows);
      setValidationReport(res);

      if (res.clients.length > 0) {
        await clientRepository.saveClients(res.clients);
        setClients(res.clients);
        onToast?.(
          `Uploaded ${res.acceptedCount} valid clients (${res.rejectedCount} errors).`,
          res.rejectedCount > 0 ? 'warning' : 'success'
        );
      } else {
        onToast?.('Upload failed: no valid client rows found.', 'error');
      }
    } catch (err) {
      onToast?.(`File parsing error: ${err.message}`, 'error');
    }
  }

  function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === 'string') {
        processUploadedText(content);
      }
    };
    reader.readAsText(file);
    e.target.value = ''; // reset file input
  }

  async function handleUseSampleData() {
    try {
      const reset = await clientRepository.resetToDefaultMock();
      setClients(reset);
      setValidationReport(null);
      onToast?.('Loaded 20 realistic heterogeneous simulated clients.', 'success');
    } catch (err) {
      onToast?.(`Failed to load mock data: ${err.message}`, 'error');
    }
  }

  async function handleClearDataset() {
    try {
      await clientRepository.clearClients();
      setClients([]);
      setValidationReport(null);
      onToast?.('Active client dataset cleared.', 'info');
    } catch (err) {
      onToast?.(`Failed to clear dataset: ${err.message}`, 'error');
    }
  }

  // ── Dispatch for Next Round ─────────────────────────────────────────
  async function handleDispatchSelection() {
    const selectedIds = rankedClients.filter(c => c.selected).map(c => c.client_id);
    if (selectedIds.length === 0) {
      onToast?.('No clients currently selected.', 'error');
      return;
    }

    try {
      setDispatching(true);
      const res = await selectClients(selectedIds, { round: flRound, weights: normalizedWeights });
      onToast?.(`✓ Round ${flRound} dispatched: [${selectedIds.slice(0, 3).join(', ')}${selectedIds.length > 3 ? '...' : ''}]`, 'success');
      setFlRound(prev => prev + 1);
    } catch (err) {
      onToast?.(`Dispatch failed: ${err.message}`, 'error');
    } finally {
      setDispatching(false);
    }
  }

  // ── UI Render ───────────────────────────────────────────────────────
  return (
    <div style={{ padding: '0 0 40px 0', color: '#e2e8f0', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      
      {/* ── HEADER ── */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
        borderBottom: '1px solid #1f2937', paddingBottom: 16, marginBottom: 20, flexWrap: 'wrap', gap: 12
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{
              background: 'var(--fl-amber-bg)', color: 'var(--fl-amber)',
              border: '1px solid var(--fl-amber-border)',
              padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, letterSpacing: '.05em'
            }}>FL ORCHESTRATOR</span>
            <span style={{ fontSize: 11, color: '#9ca3af' }}>Round {flRound}</span>
          </div>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: '#f3f4f6', margin: '4px 0 2px 0' }}>
            Intelligent Client Selection Engine
          </h2>
          <p style={{ fontSize: 12, color: '#6b7280', margin: 0 }}>
            Multi-dimensional utility scoring (Reliability, Dataset, Quality, Compute, Network) for optimal round convergence.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={handleUseSampleData}
            style={{
              fontSize: 12, padding: '7px 14px', borderRadius: 8, cursor: 'pointer',
              border: '1px solid #374151', background: '#111827', color: '#d1d5db',
              transition: 'all .15s', fontWeight: 500
            }}
            onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--fl-amber)'}
            onMouseLeave={e => e.currentTarget.style.borderColor = '#374151'}
          >
            Use Sample Data
          </button>
          
          <button
            onClick={() => exportRankedClientsToCSV(rankedClients, normalizedWeights)}
            style={{
              fontSize: 12, padding: '7px 14px', borderRadius: 8, cursor: 'pointer',
              border: '1px solid #374151', background: '#111827', color: '#d1d5db',
              transition: 'all .15s', fontWeight: 500
            }}
            onMouseEnter={e => e.currentTarget.style.borderColor = '#3b82f6'}
            onMouseLeave={e => e.currentTarget.style.borderColor = '#374151'}
          >
            Export Ranking
          </button>

          <button
            onClick={handleDispatchSelection}
            disabled={dispatching || rankedClients.length === 0}
            style={{
              fontSize: 12, padding: '7px 16px', borderRadius: 8, cursor: 'pointer',
              border: '1px solid var(--fl-amber)', background: 'var(--fl-amber)', color: '#040810',
              fontWeight: 700, transition: 'all .15s', opacity: dispatching ? 0.6 : 1,
              display: 'flex', alignItems: 'center', gap: 6
            }}
          >
            {dispatching ? 'Dispatching...' : 'Use for Next Round →'}
          </button>
        </div>
      </div>

      {/* ── METRIC SUMMARY CARDS ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
        <div className="fl-card">
          <div style={{ fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '.05em' }}>Total Available</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: '#f9fafb', marginTop: 4 }}>{selectionSummary.totalClients}</div>
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Registered edge nodes</div>
        </div>

        <div className="fl-card fl-card-amber">
          <div style={{ fontSize: 11, color: 'var(--fl-amber)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Selected Clients (K)</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--fl-amber)', marginTop: 4 }}>
            {selectionSummary.selectedCount} <span style={{ fontSize: 13, color: '#9ca3af' }}>/ {selectionSummary.totalClients}</span>
          </div>
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Top candidates selected</div>
        </div>

        <div className="fl-card">
          <div style={{ fontSize: 11, color: '#3b82f6', textTransform: 'uppercase', letterSpacing: '.05em' }}>Avg Selected Reliability</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: '#60a5fa', marginTop: 4 }}>
            {(selectionSummary.avgReliability * 100).toFixed(1)}%
          </div>
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Uptime expectation</div>
        </div>

        <div className="fl-card">
          <div style={{ fontSize: 11, color: '#10b981', textTransform: 'uppercase', letterSpacing: '.05em' }}>Avg Utility Score</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: '#34d399', marginTop: 4 }}>
            {(selectionSummary.avgScore * 100).toFixed(1)}
          </div>
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>Combined weighted rating</div>
        </div>

        <div className="fl-card">
          <div style={{ fontSize: 11, color: '#8b5cf6', textTransform: 'uppercase', letterSpacing: '.05em' }}>Baseline Gain</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: reliabilityDiff >= 0 ? '#34d399' : '#f87171', marginTop: 4 }}>
            {reliabilityDiff >= 0 ? `+${(reliabilityDiff * 100).toFixed(1)}%` : `${(reliabilityDiff * 100).toFixed(1)}%`}
          </div>
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>vs Random Baseline</div>
        </div>
      </div>

      {/* ── CONFIGURATION & SLIDERS PANEL ── */}
      <div className="fl-card" style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <span style={{ fontSize: 13, fontWeight: 600, color: '#f3f4f6' }}>Scoring Configuration & Utility Weights</span>
            <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2, fontFamily: 'monospace' }}>
              Score = {(normalizedWeights.reliability).toFixed(2)}×Rel + {(normalizedWeights.dataset).toFixed(2)}×Data + {(normalizedWeights.quality).toFixed(2)}×Qual + {(normalizedWeights.compute).toFixed(2)}×Comp + {(normalizedWeights.network).toFixed(2)}×Net
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#9ca3af' }}>
              <span>Clients Per Round (K):</span>
              <input
                type="number"
                min="1"
                max={Math.max(1, clients.length)}
                value={k}
                onChange={e => setK(Math.max(1, parseInt(e.target.value) || 1))}
                style={{
                  width: 54, background: '#111827', border: '1px solid #374151',
                  color: 'var(--fl-amber)', borderRadius: 6, padding: '3px 6px',
                  fontSize: 12, fontWeight: 700, textAlign: 'center'
                }}
              />
            </div>
            <button
              onClick={handleResetWeights}
              style={{
                fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '1px solid #374151',
                background: 'transparent', color: '#9ca3af', cursor: 'pointer'
              }}
            >
              Reset Weights
            </button>
          </div>
        </div>

        {/* Sliders Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, paddingTop: 8 }}>
          {/* Reliability */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
              <span style={{ color: 'var(--fl-metric-reliability)', fontWeight: 600 }}>Reliability</span>
              <span style={{ color: '#d1d5db', fontFamily: 'monospace' }}>{(normalizedWeights.reliability * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range" min="0" max="1" step="0.05"
              value={normalizedWeights.reliability}
              onChange={e => handleWeightChange('reliability', e.target.value)}
              className="fl-slider"
            />
          </div>

          {/* Dataset */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
              <span style={{ color: 'var(--fl-metric-dataset)', fontWeight: 600 }}>Dataset Size</span>
              <span style={{ color: '#d1d5db', fontFamily: 'monospace' }}>{(normalizedWeights.dataset * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range" min="0" max="1" step="0.05"
              value={normalizedWeights.dataset}
              onChange={e => handleWeightChange('dataset', e.target.value)}
              className="fl-slider"
            />
          </div>

          {/* Quality */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
              <span style={{ color: 'var(--fl-metric-quality)', fontWeight: 600 }}>Data Quality</span>
              <span style={{ color: '#d1d5db', fontFamily: 'monospace' }}>{(normalizedWeights.quality * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range" min="0" max="1" step="0.05"
              value={normalizedWeights.quality}
              onChange={e => handleWeightChange('quality', e.target.value)}
              className="fl-slider"
            />
          </div>

          {/* Compute */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
              <span style={{ color: 'var(--fl-metric-compute)', fontWeight: 600 }}>Compute</span>
              <span style={{ color: '#d1d5db', fontFamily: 'monospace' }}>{(normalizedWeights.compute * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range" min="0" max="1" step="0.05"
              value={normalizedWeights.compute}
              onChange={e => handleWeightChange('compute', e.target.value)}
              className="fl-slider"
            />
          </div>

          {/* Network */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
              <span style={{ color: 'var(--fl-metric-network)', fontWeight: 600 }}>Network</span>
              <span style={{ color: '#d1d5db', fontFamily: 'monospace' }}>{(normalizedWeights.network * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range" min="0" max="1" step="0.05"
              value={normalizedWeights.network}
              onChange={e => handleWeightChange('network', e.target.value)}
              className="fl-slider"
            />
          </div>
        </div>
      </div>

      {/* ── TABS: RANKING / RANDOM BASELINE & ABLATION / UPLOAD DATASET ── */}
      <div style={{ display: 'flex', borderBottom: '1px solid #1f2937', marginBottom: 16, gap: 16 }}>
        <button
          onClick={() => setActiveTab('ranking')}
          style={{
            background: 'none', border: 'none', borderBottom: activeTab === 'ranking' ? '2px solid var(--fl-amber)' : '2px solid transparent',
            color: activeTab === 'ranking' ? 'var(--fl-amber)' : '#6b7280', padding: '8px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer'
          }}
        >
          Ranked Candidates ({rankedClients.length})
        </button>

        <button
          onClick={() => setActiveTab('ablation')}
          style={{
            background: 'none', border: 'none', borderBottom: activeTab === 'ablation' ? '2px solid var(--fl-amber)' : '2px solid transparent',
            color: activeTab === 'ablation' ? 'var(--fl-amber)' : '#6b7280', padding: '8px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer'
          }}
        >
          Ablation & Baseline Comparison
        </button>

        <button
          onClick={() => setActiveTab('upload')}
          style={{
            background: 'none', border: 'none', borderBottom: activeTab === 'upload' ? '2px solid var(--fl-amber)' : '2px solid transparent',
            color: activeTab === 'upload' ? 'var(--fl-amber)' : '#6b7280', padding: '8px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer'
          }}
        >
          Import & Manage Dataset {validationReport && `(${validationReport.rejectedCount > 0 ? '⚠️' : '✓'})`}
        </button>
      </div>

      {/* ── TAB 1: RANKED TABLE ── */}
      {activeTab === 'ranking' && (
        <div className="fl-card" style={{ padding: 0, overflow: 'hidden' }}>
          {/* Table Toolbar */}
          <div style={{ padding: '12px 16px', borderBottom: '1px solid #1f2937', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="text"
                placeholder="Search by client ID or name..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={{
                  background: '#111827', border: '1px solid #374151', borderRadius: 8,
                  padding: '6px 12px', fontSize: 12, color: '#f3f4f6', width: 220
                }}
              />
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value)}
                style={{
                  background: '#111827', border: '1px solid #374151', borderRadius: 8,
                  padding: '6px 10px', fontSize: 12, color: '#d1d5db', cursor: 'pointer'
                }}
              >
                <option value="score_desc">Sort: Score (High → Low)</option>
                <option value="score_asc">Sort: Score (Low → High)</option>
                <option value="reliability_desc">Sort: Reliability</option>
                <option value="dataset_desc">Sort: Dataset Size</option>
                <option value="quality_desc">Sort: Data Quality</option>
              </select>
            </div>

            {/* Legend for Stacked Bar */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 11, color: '#9ca3af' }}>
              <span><span className="fl-legend-dot fl-dot-reliability" /> Reliability</span>
              <span><span className="fl-legend-dot fl-dot-dataset" /> Dataset</span>
              <span><span className="fl-legend-dot fl-dot-quality" /> Quality</span>
              <span><span className="fl-legend-dot fl-dot-compute" /> Compute</span>
              <span><span className="fl-legend-dot fl-dot-network" /> Network</span>
            </div>
          </div>

          {/* Table */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: '#040810', borderBottom: '1px solid #1f2937' }}>
                  <th style={{ padding: '10px 14px', textAlign: 'left', color: '#6b7280', width: 50 }}>RANK</th>
                  <th style={{ padding: '10px 14px', textAlign: 'left', color: '#6b7280' }}>CLIENT</th>
                  <th style={{ padding: '10px 14px', textAlign: 'center', color: '#6b7280' }}>STATUS</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right', color: '#6b7280' }}>RELIABILITY</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right', color: '#6b7280' }}>DATASET</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right', color: '#6b7280' }}>QUALITY</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right', color: '#6b7280' }}>COMPUTE</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right', color: '#6b7280' }}>NETWORK</th>
                  <th style={{ padding: '10px 14px', textAlign: 'left', color: '#6b7280', width: 170 }}>SCORE CONTRIBUTION</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right', color: '#6b7280', width: 70 }}>SCORE</th>
                </tr>
              </thead>
              <tbody>
                {displayClients.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ padding: 30, textAlign: 'center', color: '#6b7280' }}>
                      No clients found. Click "Use Sample Data" or import a dataset.
                    </td>
                  </tr>
                ) : (
                  displayClients.map((client) => {
                    const isSelected = client.selected;
                    const c = client.contributions;
                    const total = client.totalScore || 0.0001;

                    return (
                      <tr
                        key={client.client_id}
                        className={isSelected ? 'fl-row-selected' : 'fl-row-dimmed'}
                        style={{ borderBottom: '1px solid #111827', transition: 'background .15s' }}
                      >
                        <td style={{ padding: '10px 14px', fontWeight: 700, color: isSelected ? 'var(--fl-amber)' : '#6b7280' }}>
                          #{client.rank}
                        </td>
                        <td style={{ padding: '10px 14px' }}>
                          <div style={{ fontFamily: 'monospace', fontWeight: 600, color: '#f3f4f6' }}>{client.client_id}</div>
                          {client.name && client.name !== client.client_id && (
                            <div style={{ fontSize: 11, color: '#6b7280' }}>{client.name}</div>
                          )}
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                          <span style={{
                            fontSize: 10, padding: '2px 8px', borderRadius: 12, fontWeight: 700,
                            background: isSelected ? 'rgba(245, 158, 11, 0.15)' : '#1f2937',
                            color: isSelected ? 'var(--fl-amber)' : '#9ca3af',
                            border: isSelected ? '1px solid var(--fl-amber-border)' : '1px solid #374151'
                          }}>
                            {isSelected ? 'SELECTED' : 'DIMMED'}
                          </span>
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#93c5fd' }}>
                          {(client.normalized.reliability * 100).toFixed(0)}%
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#6ee7b7' }}>
                          {client.raw.dataset_size.toLocaleString()}
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#c4b5fd' }}>
                          {(client.normalized.data_quality * 100).toFixed(0)}%
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#fde047' }}>
                          {(client.normalized.compute * 100).toFixed(0)}%
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#67e8f9' }}>
                          {(client.normalized.network * 100).toFixed(0)}%
                        </td>

                        {/* Stacked Contribution Bar */}
                        <td style={{ padding: '10px 14px' }}>
                          <div
                            className="fl-contrib-bar"
                            title={`Breakdown: Rel=${c.reliability} (${(normalizedWeights.reliability*100).toFixed(0)}%), Data=${c.dataset} (${(normalizedWeights.dataset*100).toFixed(0)}%), Qual=${c.quality} (${(normalizedWeights.quality*100).toFixed(0)}%), Comp=${c.compute} (${(normalizedWeights.compute*100).toFixed(0)}%), Net=${c.network} (${(normalizedWeights.network*100).toFixed(0)}%)`}
                          >
                            <div className="fl-contrib-segment fl-contrib-reliability" style={{ width: `${(c.reliability / total) * 100}%` }} />
                            <div className="fl-contrib-segment fl-contrib-dataset" style={{ width: `${(c.dataset / total) * 100}%` }} />
                            <div className="fl-contrib-segment fl-contrib-quality" style={{ width: `${(c.quality / total) * 100}%` }} />
                            <div className="fl-contrib-segment fl-contrib-compute" style={{ width: `${(c.compute / total) * 100}%` }} />
                            <div className="fl-contrib-segment fl-contrib-network" style={{ width: `${(c.network / total) * 100}%` }} />
                          </div>
                        </td>

                        {/* Total Score */}
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, fontFamily: 'monospace', color: isSelected ? 'var(--fl-amber)' : '#9ca3af' }}>
                          {(client.totalScore * 100).toFixed(1)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 2: ABLATION STUDY & RANDOM BASELINE ── */}
      {activeTab === 'ablation' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          
          {/* Random Baseline Comparison Card */}
          <div className="fl-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: '#f3f4f6', margin: 0 }}>Random Baseline Comparison</h3>
                <span style={{ fontSize: 11, color: '#9ca3af' }}>Simulated Monte Carlo baseline selection</span>
              </div>
              <button
                onClick={() => setBaselineSeed(s => s + 1)}
                style={{
                  fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '1px solid #374151',
                  background: '#111827', color: '#9ca3af', cursor: 'pointer'
                }}
              >
                ↻ Re-roll Baseline
              </button>
            </div>

            <div style={{ background: '#111827', borderRadius: 8, padding: 14, border: '1px solid #1f2937', marginBottom: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 11, color: '#6b7280' }}>Intelligent Engine (Top {k})</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--fl-amber)', marginTop: 2 }}>
                    {(selectionSummary.avgReliability * 100).toFixed(1)}%
                  </div>
                  <div style={{ fontSize: 10, color: '#9ca3af' }}>Avg Reliability</div>
                </div>

                <div>
                  <div style={{ fontSize: 11, color: '#6b7280' }}>Random Baseline (K={k})</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: '#9ca3af', marginTop: 2 }}>
                    {(baseline.avgReliability * 100).toFixed(1)}%
                  </div>
                  <div style={{ fontSize: 10, color: '#9ca3af' }}>Avg Reliability</div>
                </div>
              </div>

              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #1f2937', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: '#d1d5db' }}>Reliability Differential:</span>
                <span style={{
                  fontSize: 13, fontWeight: 700,
                  color: reliabilityDiff >= 0 ? '#34d399' : '#f87171'
                }}>
                  {reliabilityDiff >= 0 ? `+${(reliabilityDiff * 100).toFixed(1)}% Improvement` : `${(reliabilityDiff * 100).toFixed(1)}%`}
                </span>
              </div>
            </div>

            <div style={{ fontSize: 11, color: '#6b7280' }}>
              Randomly chosen client IDs: <span style={{ fontFamily: 'monospace', color: '#9ca3af' }}>{baseline.clientIds.join(', ')}</span>
            </div>
          </div>

          {/* Ablation Study Presets */}
          <div className="fl-card">
            <h3 style={{ fontSize: 14, fontWeight: 700, color: '#f3f4f6', margin: '0 0 4px 0' }}>Ablation Presets Evaluation</h3>
            <p style={{ fontSize: 11, color: '#6b7280', margin: '0 0 12px 0' }}>
              Comparing model utility performance across different weighting priorities (Simulated).
            </p>

            <div style={{ height: 180, width: '100%' }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ablationData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <XAxis dataKey="name" stroke="#6b7280" fontSize={11} />
                  <YAxis stroke="#6b7280" fontSize={11} domain={[0, 100]} />
                  <Tooltip
                    contentStyle={{ background: '#0a0f1a', border: '1px solid #1f2937', borderRadius: 8, fontSize: 11 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="avgReliability" name="Avg Reliability %" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="avgScore" name="Avg Score" fill="var(--fl-amber)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 3: IMPORT & VALIDATE DATASET ── */}
      {activeTab === 'upload' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          {/* Upload Drop Zone */}
          <div className="fl-card">
            <h3 style={{ fontSize: 14, fontWeight: 700, color: '#f3f4f6', margin: '0 0 4px 0' }}>Upload Client Specifications</h3>
            <p style={{ fontSize: 11, color: '#6b7280', margin: '0 0 14px 0' }}>
              Accepts .csv files (Excel-compatible). Automatically normalizes aliases (e.g. samples, uptime, cpu).
            </p>

            <div
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: '2px dashed #374151', borderRadius: 10, padding: '30px 20px',
                textAlign: 'center', cursor: 'pointer', transition: 'all .2s',
                background: '#040810'
              }}
              onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--fl-amber)'}
              onMouseLeave={e => e.currentTarget.style.borderColor = '#374151'}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt"
                onChange={handleFileUpload}
                style={{ display: 'none' }}
              />
              <div style={{ fontSize: 24, marginBottom: 8, color: 'var(--fl-amber)' }}>⬆</div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#d1d5db' }}>Click or drop client specification file here</div>
              <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4 }}>CSV formatted edge client matrix</div>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button
                onClick={downloadCSVTemplate}
                style={{
                  flex: 1, fontSize: 11, padding: '7px 10px', borderRadius: 6,
                  border: '1px solid #374151', background: '#111827', color: '#d1d5db', cursor: 'pointer'
                }}
              >
                Download CSV Template
              </button>
              <button
                onClick={handleClearDataset}
                style={{
                  fontSize: 11, padding: '7px 10px', borderRadius: 6,
                  border: '1px solid #7f1d1d', background: '#2d0f0f', color: '#f87171', cursor: 'pointer'
                }}
              >
                Clear Dataset
              </button>
            </div>
          </div>

          {/* Validation & Ingestion Status */}
          <div className="fl-card">
            <h3 style={{ fontSize: 14, fontWeight: 700, color: '#f3f4f6', margin: '0 0 4px 0' }}>Dataset Ingestion & Validation Report</h3>
            <p style={{ fontSize: 11, color: '#6b7280', margin: '0 0 12px 0' }}>
              IndexedDB local persistence status and row validation feedback.
            </p>

            {validationReport ? (
              <div>
                <div style={{
                  padding: 10, borderRadius: 8, marginBottom: 12,
                  background: validationReport.rejectedCount > 0 ? '#2d1a08' : '#0d3d2a',
                  border: validationReport.rejectedCount > 0 ? '1px solid #78350f' : '1px solid #166534',
                  color: validationReport.rejectedCount > 0 ? '#fbbf24' : '#4ade80', fontSize: 12
                }}>
                  {validationReport.acceptedCount} clients accepted. {validationReport.rejectedCount} errors detected.
                </div>

                {validationReport.errors.length > 0 && (
                  <div style={{ maxHeight: 160, overflowY: 'auto', background: '#111827', borderRadius: 8, padding: 8 }}>
                    {validationReport.errors.map((err, idx) => (
                      <div key={idx} style={{ fontSize: 11, color: '#f87171', borderBottom: '1px solid #1f2937', padding: '4px 0' }}>
                        Row {err.row} [{err.client_id}]: {err.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: '#6b7280', padding: 20, textAlign: 'center', background: '#040810', borderRadius: 8 }}>
                Currently using {clients.length} clients stored in local memory & IndexedDB cache.
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
}

