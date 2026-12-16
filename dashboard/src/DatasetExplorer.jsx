import React, { useState, useEffect } from 'react';
import {
  Database, Layers, Image as ImageIcon, BarChart2,
  PieChart, RefreshCw, Filter, ChevronLeft, ChevronRight, CheckCircle2, AlertTriangle, Eye
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell
} from 'recharts';

export default function DatasetExplorer({ API, C, showToast }) {
  // ── Overview state ──────────────────────────────────────────────────────────
  const [info, setInfo] = useState(null);
  const [loadingInfo, setLoadingInfo] = useState(true);

  // ── Image explorer state ────────────────────────────────────────────────────
  const [split, setSplit] = useState('train');
  const [classFilter, setClassFilter] = useState('');
  const [page, setPage] = useState(1);
  const [samplesData, setSamplesData] = useState({ samples: [], total_samples: 0, total_pages: 1 });
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);

  // ── Partition preview state ─────────────────────────────────────────────────
  const [distribution, setDistribution] = useState('non_iid');
  const [numClients, setNumClients] = useState(5);
  const [alpha, setAlpha] = useState(0.5);
  const [seed, setSeed] = useState(42);
  const [partitionData, setPartitionData] = useState(null);
  const [loadingPartition, setLoadingPartition] = useState(false);

  // ── Fetch Overview ──────────────────────────────────────────────────────────
  const fetchDatasetInfo = async () => {
    setLoadingInfo(true);
    try {
      const res = await fetch(`${API}/fl/dataset-info`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setInfo(data);
    } catch (e) {
      showToast?.(`Failed to load dataset info: ${e.message}`, 'error');
    } finally {
      setLoadingInfo(false);
    }
  };

  // ── Fetch Samples ───────────────────────────────────────────────────────────
  const fetchSamples = async (s = split, c = classFilter, p = page) => {
    setLoadingSamples(true);
    try {
      let url = `${API}/fl/dataset/samples?split=${s}&page=${p}&page_size=24`;
      if (c !== '') url += `&class_id=${c}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSamplesData(data);
    } catch (e) {
      showToast?.(`Failed to load image samples: ${e.message}`, 'error');
    } finally {
      setLoadingSamples(false);
    }
  };

  // ── Fetch Partition Preview ─────────────────────────────────────────────────
  const fetchPartitionPreview = async () => {
    setLoadingPartition(true);
    try {
      const url = `${API}/fl/dataset/partition-preview?distribution=${distribution}&num_clients=${numClients}&alpha=${alpha}&seed=${seed}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setPartitionData(data);
    } catch (e) {
      showToast?.(`Failed to preview partition: ${e.message}`, 'error');
    } finally {
      setLoadingPartition(false);
    }
  };

  useEffect(() => {
    fetchDatasetInfo();
    fetchPartitionPreview();
  }, []);

  useEffect(() => {
    fetchSamples(split, classFilter, page);
  }, [split, classFilter, page]);

  const selectStyle = {
    background: C.s2,
    color: C.text,
    border: `1px solid ${C.border}`,
    borderRadius: 8,
    padding: '7px 12px',
    fontFamily: 'Outfit',
    fontSize: 12,
    outline: 'none'
  };

  const chartColors = [
    '#CCFF00', '#FF3CAC', '#7B5CE8', '#00E5A0',
    '#FFB800', '#00C2FF', '#FF5C5C', '#A855F7', '#38BDF8'
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ── Header ───────────────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ fontFamily: 'Outfit', fontSize: 22, fontWeight: 700, color: C.text, margin: '0 0 4px' }}>
            PathMNIST Dataset Explorer
          </h2>
          <p style={{ fontFamily: 'Outfit', fontSize: 13, color: C.muted, margin: 0 }}>
            Colorectal cancer histology dataset from MedMNIST v2 (89,996 training samples, 9 tissue classes)
          </p>
        </div>
        <button
          onClick={() => { fetchDatasetInfo(); fetchSamples(); fetchPartitionPreview(); }}
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '8px 16px', borderRadius: 10, border: `1px solid ${C.border}`,
            background: C.s1, color: C.subtle, fontFamily: 'Outfit', fontSize: 13, cursor: 'pointer'
          }}
        >
          <RefreshCw size={14} /> Refresh Data
        </button>
      </div>

      {/* ── Section A: Dataset Overview Cards ─────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
        {[
          { label: 'Dataset', val: info?.dataset || 'PathMNIST', unit: 'MedMNIST v2', accent: C.lime },
          { label: 'Total Samples', val: (info?.total_samples || 107180).toLocaleString(), unit: 'samples', accent: C.emerald },
          { label: 'Train Split', val: (info?.train_samples || 89996).toLocaleString(), unit: '84.0%', accent: C.violet },
          { label: 'Val Split', val: (info?.val_samples || 10004).toLocaleString(), unit: '9.3%', accent: C.amber },
          { label: 'Test Split', val: (info?.test_samples || 7180).toLocaleString(), unit: '6.7%', accent: C.pink },
          { label: 'Dimensions', val: `${info?.dimensions || '28x28'} RGB`, unit: `${info?.channels || 3} channels`, accent: C.lime },
          { label: 'Classes', val: `${info?.num_classes || 9}`, unit: 'tissues', accent: C.emerald },
          { label: 'Status', val: info?.available ? 'Available' : 'Online', unit: 'Local NPZ', accent: C.emerald }
        ].map((card, i) => (
          <div key={i} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 14, padding: '16px 18px' }}>
            <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.1em' }}>
              {card.label}
            </span>
            <p style={{ fontFamily: 'Outfit', fontSize: 22, fontWeight: 700, color: card.accent, margin: '6px 0 2px' }}>
              {card.val}
            </p>
            <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted }}>
              {card.unit}
            </span>
          </div>
        ))}
      </div>

      {/* ── Section C: Class Distribution ───────────────────────────────────────── */}
      <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '22px 24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h3 style={{ fontFamily: 'Outfit', fontWeight: 600, fontSize: 16, color: C.text, margin: '0 0 4px' }}>
              Training Split Class Distribution (9 Classes)
            </h3>
            <p style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, margin: 0 }}>
              Calculated dynamically from the 89,996 training samples in PathMNIST
            </p>
          </div>
        </div>

        {info?.class_distribution ? (
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 24, alignItems: 'center' }}>
            <div style={{ height: 260 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={info.class_distribution} margin={{ top: 10, right: 10, left: 10, bottom: 20 }}>
                  <XAxis
                    dataKey="class_id"
                    tick={{ fill: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={id => `C${id}`}
                    axisLine={{ stroke: C.border }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: C.border }}
                    tickLine={false}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div style={{ background: C.s2, border: `1px solid ${C.border}`, padding: '10px 14px', borderRadius: 8 }}>
                          <p style={{ fontFamily: 'Outfit', fontWeight: 700, color: C.lime, margin: 0 }}>{d.label}</p>
                          <p style={{ fontFamily: 'JetBrains Mono', fontSize: 12, color: C.text, margin: '4px 0 0' }}>
                            Class {d.class_id}: {d.count.toLocaleString()} samples ({d.percentage}%)
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                    {info.class_distribution.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={chartColors[index % chartColors.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
              {info.class_distribution.map((c, i) => (
                <div
                  key={c.class_id}
                  onClick={() => { setClassFilter(classFilter === String(c.class_id) ? '' : String(c.class_id)); setPage(1); }}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '6px 12px', borderRadius: 8, background: classFilter === String(c.class_id) ? `${C.lime}15` : C.s2,
                    border: `1px solid ${classFilter === String(c.class_id) ? C.lime : C.border}`, cursor: 'pointer', transition: 'all 0.15s'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <div style={{ width: 10, height: 10, borderRadius: '50%', background: chartColors[i % chartColors.length], flexShrink: 0 }} />
                    <span style={{ fontFamily: 'Outfit', fontSize: 12, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {c.label}
                    </span>
                  </div>
                  <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted, flexShrink: 0, marginLeft: 8 }}>
                    {c.count.toLocaleString()} ({c.percentage}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p style={{ fontFamily: 'Outfit', fontSize: 13, color: C.muted }}>Loading distribution...</p>
        )}
      </div>

      {/* ── Section B: Image Explorer ─────────────────────────────────────────── */}
      <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '22px 24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
          <div>
            <h3 style={{ fontFamily: 'Outfit', fontWeight: 600, fontSize: 16, color: C.text, margin: '0 0 4px' }}>
              Real Image Explorer
            </h3>
            <p style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, margin: 0 }}>
              Live 28x28 histological images streamed directly from local PathMNIST NPZ
            </p>
          </div>

          {/* Controls: Split, Class Filter, Pagination */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', background: C.s2, borderRadius: 8, padding: 3, border: `1px solid ${C.border}` }}>
              {['train', 'val', 'test'].map(s => (
                <button
                  key={s}
                  onClick={() => { setSplit(s); setPage(1); }}
                  style={{
                    padding: '5px 12px', borderRadius: 6, border: 'none',
                    background: split === s ? C.lime : 'transparent',
                    color: split === s ? C.bg : C.muted,
                    fontFamily: 'Outfit', fontSize: 12, fontWeight: 600, cursor: 'pointer'
                  }}
                >
                  {s.toUpperCase()}
                </button>
              ))}
            </div>

            <select
              value={classFilter}
              onChange={e => { setClassFilter(e.target.value); setPage(1); }}
              style={selectStyle}
            >
              <option value="">All 9 Classes</option>
              {info?.class_distribution?.map(c => (
                <option key={c.class_id} value={c.class_id}>
                  Class {c.class_id}: {c.label}
                </option>
              ))}
            </select>

            {/* Page navigation */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                disabled={page <= 1 || loadingSamples}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                style={{
                  padding: '6px 10px', borderRadius: 8, border: `1px solid ${C.border}`,
                  background: C.s2, color: page <= 1 ? C.muted : C.text, cursor: page <= 1 ? 'default' : 'pointer'
                }}
              >
                <ChevronLeft size={14} />
              </button>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 12, color: C.subtle }}>
                {page} / {samplesData.total_pages || 1}
              </span>
              <button
                disabled={page >= samplesData.total_pages || loadingSamples}
                onClick={() => setPage(p => p + 1)}
                style={{
                  padding: '6px 10px', borderRadius: 8, border: `1px solid ${C.border}`,
                  background: C.s2, color: page >= samplesData.total_pages ? C.muted : C.text,
                  cursor: page >= samplesData.total_pages ? 'default' : 'pointer'
                }}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* Thumbnail Grid */}
        {loadingSamples ? (
          <div style={{ padding: '40px 0', textAlign: 'center', color: C.muted, fontFamily: 'Outfit' }}>
            Loading images from PathMNIST NPZ...
          </div>
        ) : samplesData.samples?.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 12 }}>
            {samplesData.samples.map(item => (
              <div
                key={item.index}
                onClick={() => setPreviewImage(item)}
                style={{
                  background: C.s2, border: `1px solid ${C.border}`, borderRadius: 10, padding: 8,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                  cursor: 'pointer', transition: 'transform 0.1s, border-color 0.1s'
                }}
                onMouseEnter={e => e.currentTarget.style.borderColor = C.lime}
                onMouseLeave={e => e.currentTarget.style.borderColor = C.border}
              >
                <img
                  src={item.image_data}
                  alt={item.class_name}
                  style={{ width: 84, height: 84, imageRendering: 'pixelated', borderRadius: 6, background: '#000' }}
                />
                <div style={{ width: '100%', textAlign: 'center' }}>
                  <span style={{
                    display: 'inline-block', fontSize: 10, fontFamily: 'JetBrains Mono',
                    color: chartColors[item.class_id % chartColors.length], fontWeight: 700
                  }}>
                    Class {item.class_id}
                  </span>
                  <p style={{
                    fontFamily: 'Outfit', fontSize: 11, color: C.subtle, margin: '2px 0 0',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                  }}>
                    {item.class_name}
                  </p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ padding: '30px 0', textAlign: 'center', color: C.muted, fontFamily: 'Outfit' }}>
            No images found for this filter.
          </div>
        )}
      </div>

      {/* ── Section D: Federated Partitioning Simulation ──────────────────────── */}
      <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '22px 24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <div>
            <h3 style={{ fontFamily: 'Outfit', fontWeight: 600, fontSize: 16, color: C.text, margin: '0 0 4px' }}>
              PathMNIST Client Partitioning (IID vs Non-IID Dirichlet)
            </h3>
            <p style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, margin: 0 }}>
              Simulate how training samples are split among heterogeneous FL clients using the backend partition engine
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, marginRight: 6 }}>TYPE:</span>
              <select value={distribution} onChange={e => setDistribution(e.target.value)} style={selectStyle}>
                <option value="non_iid">Non-IID (Dirichlet)</option>
                <option value="iid">IID (Uniform)</option>
              </select>
            </div>

            <div>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, marginRight: 6 }}>CLIENTS:</span>
              <input
                type="number" min="2" max="10" value={numClients}
                onChange={e => setNumClients(Math.max(2, Math.min(10, parseInt(e.target.value) || 5)))}
                style={{ ...selectStyle, width: 55, textAlign: 'center' }}
              />
            </div>

            {distribution === 'non_iid' && (
              <div>
                <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, marginRight: 6 }}>ALPHA (α):</span>
                <input
                  type="number" step="0.1" min="0.1" max="5.0" value={alpha}
                  onChange={e => setAlpha(parseFloat(e.target.value) || 0.5)}
                  style={{ ...selectStyle, width: 60, textAlign: 'center' }}
                />
              </div>
            )}

            <div>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, marginRight: 6 }}>SEED:</span>
              <input
                type="number" value={seed}
                onChange={e => setSeed(parseInt(e.target.value) || 42)}
                style={{ ...selectStyle, width: 60, textAlign: 'center' }}
              />
            </div>

            <button
              onClick={fetchPartitionPreview}
              disabled={loadingPartition}
              style={{
                padding: '8px 16px', borderRadius: 8, border: 'none',
                background: C.lime, color: C.bg, fontFamily: 'Outfit', fontSize: 12, fontWeight: 700, cursor: 'pointer'
              }}
            >
              {loadingPartition ? 'Computing...' : 'Simulate Partition'}
            </button>
          </div>
        </div>

        {partitionData && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Integrity verification badge */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px',
              borderRadius: 10, background: partitionData.no_duplicates_or_missing ? `${C.emerald}12` : `${C.pink}12`,
              border: `1px solid ${partitionData.no_duplicates_or_missing ? C.emerald + '40' : C.pink + '40'}`
            }}>
              <CheckCircle2 size={16} color={partitionData.no_duplicates_or_missing ? C.emerald : C.pink} />
              <span style={{ fontFamily: 'Outfit', fontSize: 13, color: partitionData.no_duplicates_or_missing ? C.emerald : C.pink }}>
                {partitionData.no_duplicates_or_missing
                  ? `Integrity Verified: Exactly ${partitionData.total_allocated.toLocaleString()} of ${partitionData.total_dataset_samples.toLocaleString()} samples partitioned with 0 duplicates and 0 missing.`
                  : `Discrepancy detected in partition allocation.`}
              </span>
            </div>

            {/* Clients Sample Allocation Bar Chart */}
            <div style={{ height: 220 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={partitionData.clients} margin={{ top: 10, right: 10, left: 10, bottom: 10 }}>
                  <XAxis dataKey="client_id" tick={{ fill: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }} axisLine={{ stroke: C.border }} tickLine={false} />
                  <YAxis tick={{ fill: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }} axisLine={{ stroke: C.border }} tickLine={false} />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div style={{ background: C.s2, border: `1px solid ${C.border}`, padding: '10px 14px', borderRadius: 8 }}>
                          <p style={{ fontFamily: 'Outfit', fontWeight: 700, color: C.lime, margin: 0 }}>{d.client_id}</p>
                          <p style={{ fontFamily: 'JetBrains Mono', fontSize: 12, color: C.text, margin: '4px 0 0' }}>
                            Assigned Samples: {d.sample_count.toLocaleString()} ({(d.sample_count / partitionData.total_dataset_samples * 100).toFixed(1)}%)
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="sample_count" fill={C.lime} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Per-client Class Heterogeneity Table */}
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${C.border}` }}>
                    <th style={{ textAlign: 'left', padding: '8px 12px', color: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}>CLIENT</th>
                    <th style={{ textAlign: 'left', padding: '8px 12px', color: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}>SAMPLES</th>
                    <th style={{ textAlign: 'left', padding: '8px 12px', color: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}>CLASS HETEROGENEITY (C0 - C8)</th>
                  </tr>
                </thead>
                <tbody>
                  {partitionData.clients.map(c => (
                    <tr key={c.client_id} style={{ borderBottom: `1px solid ${C.border}40` }}>
                      <td style={{ padding: '8px 12px', fontFamily: 'JetBrains Mono', fontSize: 12, color: C.text, fontWeight: 600 }}>
                        {c.client_id}
                      </td>
                      <td style={{ padding: '8px 12px', fontFamily: 'JetBrains Mono', fontSize: 12, color: C.lime }}>
                        {c.sample_count.toLocaleString()}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        <div style={{ display: 'flex', height: 14, borderRadius: 4, overflow: 'hidden', width: '100%', maxWidth: 450, background: C.s2 }}>
                          {c.class_counts.map((cnt, ci) => {
                            const pct = c.sample_count > 0 ? (cnt / c.sample_count) * 100 : 0;
                            if (pct === 0) return null;
                            return (
                              <div
                                key={ci}
                                title={`Class ${ci}: ${cnt} samples (${pct.toFixed(1)}%)`}
                                style={{ width: `${pct}%`, background: chartColors[ci % chartColors.length] }}
                              />
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ── Modal: High-Res Image Preview ──────────────────────────────────────── */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(5, 3, 14, 0.85)', backdropFilter: 'blur(8px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16,
              padding: 24, maxWidth: 360, width: '90%', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center'
            }}
          >
            <h3 style={{ fontFamily: 'Outfit', fontSize: 18, fontWeight: 700, color: C.text, margin: '0 0 6px' }}>
              {previewImage.class_name}
            </h3>
            <span style={{
              display: 'inline-block', fontSize: 11, fontFamily: 'JetBrains Mono',
              color: chartColors[previewImage.class_id % chartColors.length], fontWeight: 700, marginBottom: 16
            }}>
              Class ID: {previewImage.class_id} · Index #{previewImage.index}
            </span>

            <img
              src={previewImage.image_data}
              alt={previewImage.class_name}
              style={{
                width: 200, height: 200, imageRendering: 'pixelated',
                borderRadius: 12, border: `2px solid ${C.border}`, background: '#000', marginBottom: 20
              }}
            />

            <button
              onClick={() => setPreviewImage(null)}
              style={{
                width: '100%', padding: '10px', borderRadius: 10, border: 'none',
                background: C.lime, color: C.bg, fontFamily: 'Outfit', fontSize: 13, fontWeight: 700, cursor: 'pointer'
              }}
            >
              Close Preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
