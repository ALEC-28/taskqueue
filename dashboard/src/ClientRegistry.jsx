import React, { useState, useEffect, useMemo } from 'react';
import {
  Users, RefreshCw, Plus, Edit2, Trash2, CheckCircle2, XCircle,
  AlertTriangle, Download, Upload, Search, Filter, Cpu, Database, Activity, Wifi, Shield
} from 'lucide-react';

export default function ClientRegistry({ API, C, showToast }) {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedClient, setSelectedClient] = useState(null);

  // Form modal (Add / Edit)
  const [showModal, setShowModal] = useState(false);
  const [modalMode, setModalMode] = useState('add'); // 'add' or 'edit'
  const [formData, setFormData] = useState({
    id: '',
    name: '',
    cpu_cores: 4,
    ram_gb: 8,
    network_latency_ms: 50,
    dataset_size: 1500,
    data_quality: 0.85,
    reliability_prior: 0.90,
    status: 'active'
  });
  const [submitting, setSubmitting] = useState(false);

  // Seed modal
  const [showSeedModal, setShowSeedModal] = useState(false);
  const [seedCount, setSeedCount] = useState(10);
  const [seedProfile, setSeedProfile] = useState('mixed');
  const [seedValue, setSeedValue] = useState(42);
  const [seeding, setSeeding] = useState(false);

  // ── Fetch Clients ─────────────────────────────────────────────────────────
  const fetchClients = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/fl/clients`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setClients(data.clients || []);
    } catch (e) {
      showToast?.(`Failed to load clients: ${e.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchClients();
  }, []);

  // ── Toggle Client Status ──────────────────────────────────────────────────
  const toggleStatus = async (clientId, currentStatus) => {
    const nextStatus = currentStatus === 'active' ? 'inactive' : 'active';
    try {
      const res = await fetch(`${API}/fl/clients/${clientId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast?.(`Client ${clientId} marked as ${nextStatus}`, 'success');
      fetchClients();
    } catch (e) {
      showToast?.(`Error updating client: ${e.message}`, 'error');
    }
  };

  // ── Delete / Deactivate Client ────────────────────────────────────────────
  const handleDelete = async (clientId) => {
    if (!window.confirm(`Are you sure you want to delete/deactivate client ${clientId}?`)) return;
    try {
      const res = await fetch(`${API}/fl/clients/${clientId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast?.(`Client ${clientId} deactivated`, 'success');
      if (selectedClient?.id === clientId) setSelectedClient(null);
      fetchClients();
    } catch (e) {
      showToast?.(`Error deleting client: ${e.message}`, 'error');
    }
  };

  // ── Save Client (Create or Update) ────────────────────────────────────────
  const handleSaveClient = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (modalMode === 'add') {
        const res = await fetch(`${API}/fl/clients`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData)
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
        showToast?.(`Client ${formData.id} registered successfully`, 'success');
      } else {
        const res = await fetch(`${API}/fl/clients/${formData.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData)
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
        showToast?.(`Client ${formData.id} updated`, 'success');
      }
      setShowModal(false);
      fetchClients();
    } catch (err) {
      showToast?.(`Error saving client: ${err.message}`, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Seed Clients ──────────────────────────────────────────────────────────
  const handleSeed = async () => {
    setSeeding(true);
    try {
      const res = await fetch(`${API}/fl/clients/seed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count: parseInt(seedCount), profile: seedProfile, seed: parseInt(seedValue) })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      showToast?.(`Successfully generated ${data.count} simulated clients`, 'success');
      setShowSeedModal(false);
      fetchClients();
    } catch (e) {
      showToast?.(`Seed error: ${e.message}`, 'error');
    } finally {
      setSeeding(false);
    }
  };

  // ── Filter & Search ───────────────────────────────────────────────────────
  const filteredClients = useMemo(() => {
    let list = [...clients];
    if (statusFilter !== 'all') {
      list = list.filter(c => c.status === statusFilter);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(c =>
        (c.id || '').toLowerCase().includes(q) ||
        (c.name || '').toLowerCase().includes(q) ||
        (c.source || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [clients, search, statusFilter]);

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

  const inputStyle = {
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

  const statusColor = (s) => s === 'active' ? C.emerald : s === 'busy' ? C.amber : C.pink;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ── Header & Action Bar ──────────────────────────────────────────────── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ fontFamily: 'Outfit', fontSize: 22, fontWeight: 700, color: C.text, margin: '0 0 4px' }}>
            FL Client Registry
          </h2>
          <p style={{ fontFamily: 'Outfit', fontSize: 13, color: C.muted, margin: 0 }}>
            PostgreSQL client registry representing heterogeneous simulated FL participants
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            onClick={() => {
              setModalMode('add');
              setFormData({
                id: `client_${String(clients.length + 1).padStart(3, '0')}`,
                name: `Hospital Node ${clients.length + 1}`,
                cpu_cores: 4, ram_gb: 8, network_latency_ms: 60,
                dataset_size: 1500, data_quality: 0.85, reliability_prior: 0.90, status: 'active'
              });
              setShowModal(true);
            }}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 14px', borderRadius: 10, border: 'none',
              background: C.lime, color: C.bg, fontFamily: 'Outfit', fontSize: 12, fontWeight: 700, cursor: 'pointer'
            }}
          >
            <Plus size={14} /> Register Client
          </button>

          <button
            onClick={() => setShowSeedModal(true)}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 14px', borderRadius: 10, border: `1px solid ${C.violet}50`,
              background: `${C.violet}14`, color: C.violet, fontFamily: 'Outfit', fontSize: 12, fontWeight: 600, cursor: 'pointer'
            }}
          >
            ✦ Generate Heterogeneous Pool
          </button>

          <a
            href={`${API}/fl/clients/export`}
            download
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 14px', borderRadius: 10, border: `1px solid ${C.border}`,
              background: C.s1, color: C.subtle, fontFamily: 'Outfit', fontSize: 12, textDecoration: 'none', cursor: 'pointer'
            }}
          >
            <Download size={14} /> Export CSV
          </a>

          <button
            onClick={fetchClients}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 14px', borderRadius: 10, border: `1px solid ${C.border}`,
              background: C.s1, color: C.subtle, fontFamily: 'Outfit', fontSize: 12, cursor: 'pointer'
            }}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {/* ── Summary Stats ────────────────────────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
        {[
          { label: 'Total Clients', val: clients.length, accent: C.lime },
          { label: 'Active', val: clients.filter(c => c.status === 'active').length, accent: C.emerald },
          { label: 'Inactive / Offline', val: clients.filter(c => c.status !== 'active').length, accent: C.pink },
          { label: 'On Cooldown', val: clients.filter(c => (c.cooldown_rounds_left || 0) > 0).length, accent: C.amber },
        ].map((s, i) => (
          <div key={i} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 14, padding: '16px 20px' }}>
            <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.1em' }}>
              {s.label}
            </span>
            <p style={{ fontFamily: 'Outfit', fontSize: 28, fontWeight: 700, color: s.accent, margin: '6px 0 0' }}>
              {s.val}
            </p>
          </div>
        ))}
      </div>

      {/* ── Filter & Search Bar ──────────────────────────────────────────────── */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', width: 280 }}>
          <Search size={14} style={{ position: 'absolute', left: 12, top: 11, color: C.muted }} />
          <input
            placeholder="Search ID, name, or source..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ ...inputStyle, paddingLeft: 34, borderRadius: 20 }}
          />
        </div>

        <div style={{ display: 'flex', background: C.s1, borderRadius: 20, padding: 3, border: `1px solid ${C.border}` }}>
          {['all', 'active', 'inactive', 'unhealthy'].map(st => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              style={{
                padding: '5px 14px', borderRadius: 16, border: 'none',
                background: statusFilter === st ? `${C.lime}20` : 'transparent',
                color: statusFilter === st ? C.lime : C.muted,
                fontFamily: 'Outfit', fontSize: 12, fontWeight: 600, cursor: 'pointer'
              }}
            >
              {st.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* ── Main Clients Table ───────────────────────────────────────────────── */}
      <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: '22px 24px', overflowX: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 14 }}>
          <span style={{ fontFamily: 'Outfit', fontWeight: 600, fontSize: 15, color: C.text }}>
            Registered Clients ({filteredClients.length})
          </span>
          <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted }}>
            Source: PostgreSQL table `fl_clients`
          </span>
        </div>

        {loading ? (
          <div style={{ padding: '40px 0', textAlign: 'center', color: C.muted, fontFamily: 'Outfit' }}>
            Loading client registry...
          </div>
        ) : filteredClients.length === 0 ? (
          <div style={{ padding: '40px 0', textAlign: 'center', color: C.muted, fontFamily: 'Outfit' }}>
            No clients found matching the query.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 940 }}>
            <thead>
              <tr style={{ borderBottom: `1px solid ${C.border}` }}>
                {['ID', 'Name', 'Status', 'Reliability', 'Compute (CPU/RAM)', 'Latency', 'Dataset Size', 'Quality', 'Cooldown', 'Actions'].map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '10px 12px 10px 0', color: C.muted, fontSize: 10, fontFamily: 'JetBrains Mono', textTransform: 'uppercase' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredClients.map(c => {
                const isSelected = selectedClient?.id === c.id;
                return (
                  <tr
                    key={c.id}
                    onClick={() => setSelectedClient(c)}
                    style={{
                      borderBottom: `1px solid ${C.border}40`, cursor: 'pointer',
                      background: isSelected ? `${C.lime}08` : 'transparent',
                      transition: 'background 0.15s'
                    }}
                    onMouseEnter={e => { if (!isSelected) e.currentTarget.style.background = C.s2; }}
                    onMouseLeave={e => { if (!isSelected) e.currentTarget.style.background = 'transparent'; }}
                  >
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'JetBrains Mono', fontSize: 12, color: C.text, fontWeight: 600 }}>
                      {c.id}
                    </td>
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'Outfit', fontSize: 13, color: C.subtle }}>
                      {c.name}
                    </td>
                    <td style={{ padding: '10px 12px 10px 0' }}>
                      <span style={{
                        fontSize: 10, padding: '3px 8px', borderRadius: 8,
                        background: `${statusColor(c.status)}18`, color: statusColor(c.status),
                        border: `1px solid ${statusColor(c.status)}40`, fontFamily: 'Outfit', fontWeight: 600
                      }}>
                        {c.status}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'JetBrains Mono', fontSize: 12, color: C.emerald }}>
                      {Number(c.reliability_score || c.reliability_prior || 0.9).toFixed(2)}
                    </td>
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'JetBrains Mono', fontSize: 11, color: C.subtle }}>
                      {c.cpu_cores || 2} cores · {c.ram_gb || 4} GB
                    </td>
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'JetBrains Mono', fontSize: 11, color: (c.network_latency_ms || 100) > 150 ? C.amber : C.text }}>
                      {c.network_latency_ms || 100} ms
                    </td>
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'JetBrains Mono', fontSize: 11, color: C.lime }}>
                      {(c.dataset_size || 500).toLocaleString()}
                    </td>
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'JetBrains Mono', fontSize: 11, color: (c.data_quality || 0.8) >= 0.8 ? C.emerald : C.pink }}>
                      {Number(c.data_quality || 0.8).toFixed(2)}
                    </td>
                    <td style={{ padding: '10px 12px 10px 0', fontFamily: 'JetBrains Mono', fontSize: 11, color: (c.cooldown_rounds_left || 0) > 0 ? C.amber : C.muted }}>
                      {(c.cooldown_rounds_left || 0) > 0 ? `${c.cooldown_rounds_left} rds` : 'None'}
                    </td>
                    <td style={{ padding: '10px 0' }}>
                      <div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => toggleStatus(c.id, c.status)}
                          title="Toggle Status"
                          style={{
                            padding: '4px 8px', borderRadius: 6, border: `1px solid ${C.border}`,
                            background: C.s2, color: c.status === 'active' ? C.pink : C.emerald,
                            fontFamily: 'Outfit', fontSize: 11, cursor: 'pointer'
                          }}
                        >
                          {c.status === 'active' ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          onClick={() => {
                            setModalMode('edit');
                            setFormData({
                              id: c.id, name: c.name || '', cpu_cores: c.cpu_cores || 2, ram_gb: c.ram_gb || 4,
                              network_latency_ms: c.network_latency_ms || 100, dataset_size: c.dataset_size || 500,
                              data_quality: c.data_quality || 0.8, reliability_prior: c.reliability_prior || 0.9, status: c.status || 'active'
                            });
                            setShowModal(true);
                          }}
                          title="Edit Client"
                          style={{
                            padding: '4px 8px', borderRadius: 6, border: `1px solid ${C.border}`,
                            background: C.s2, color: C.subtle, cursor: 'pointer'
                          }}
                        >
                          <Edit2 size={12} />
                        </button>
                        <button
                          onClick={() => handleDelete(c.id)}
                          title="Delete Client"
                          style={{
                            padding: '4px 8px', borderRadius: 6, border: `1px solid ${C.border}`,
                            background: C.s2, color: C.pink, cursor: 'pointer'
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ── Client Details Drawer / Card ─────────────────────────────────────── */}
      {selectedClient && (
        <div style={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 18, padding: '22px 24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div>
              <h3 style={{ fontFamily: 'Outfit', fontSize: 16, fontWeight: 700, color: C.text, margin: 0 }}>
                Participant Node Details: {selectedClient.name} ({selectedClient.id})
              </h3>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted }}>
                Simulated heterogeneous edge participant
              </span>
            </div>
            <button
              onClick={() => setSelectedClient(null)}
              style={{ background: 'none', border: 'none', color: C.muted, fontSize: 16, cursor: 'pointer' }}
            >
              ✕
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            <div style={{ background: C.s1, borderRadius: 12, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}>
                <Cpu size={14} /> HARDWARE CAPABILITIES
              </div>
              <p style={{ fontFamily: 'Outfit', fontSize: 14, color: C.text, margin: '6px 0 0' }}>
                {selectedClient.cpu_cores || 2} CPU Cores · {selectedClient.ram_gb || 4} GB RAM
              </p>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.subtle }}>
                Normalized Compute: {selectedClient.score_components?.compute ? Number(selectedClient.score_components.compute).toFixed(3) : '—'}
              </span>
            </div>

            <div style={{ background: C.s1, borderRadius: 12, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}>
                <Wifi size={14} /> NETWORK LATENCY
              </div>
              <p style={{ fontFamily: 'Outfit', fontSize: 14, color: C.text, margin: '6px 0 0' }}>
                {selectedClient.network_latency_ms || 100} ms
              </p>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.subtle }}>
                Normalized Network: {selectedClient.score_components?.network ? Number(selectedClient.score_components.network).toFixed(3) : '—'}
              </span>
            </div>

            <div style={{ background: C.s1, borderRadius: 12, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}>
                <Database size={14} /> DATASET & QUALITY
              </div>
              <p style={{ fontFamily: 'Outfit', fontSize: 14, color: C.text, margin: '6px 0 0' }}>
                {(selectedClient.dataset_size || 500).toLocaleString()} samples · {Number(selectedClient.data_quality || 0.8).toFixed(2)} DQ
              </p>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.subtle }}>
                Normalized Data Size: {selectedClient.score_components?.dataset ? Number(selectedClient.score_components.dataset).toFixed(3) : '—'}
              </span>
            </div>

            <div style={{ background: C.s1, borderRadius: 12, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: C.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }}>
                <Shield size={14} /> RELIABILITY & HEARTBEAT
              </div>
              <p style={{ fontFamily: 'Outfit', fontSize: 14, color: C.emerald, margin: '6px 0 0' }}>
                Score: {Number(selectedClient.reliability_score || selectedClient.reliability_prior || 0.9).toFixed(3)}
              </p>
              <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: C.muted }}>
                Last heartbeat: {selectedClient.last_heartbeat ? new Date(selectedClient.last_heartbeat).toLocaleTimeString() : 'Recent'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Register / Edit Client ────────────────────────────────────── */}
      {showModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(5, 3, 14, 0.85)', backdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999
        }}>
          <form
            onSubmit={handleSaveClient}
            style={{
              background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16,
              padding: 24, maxWidth: 440, width: '90%', display: 'flex', flexDirection: 'column', gap: 14
            }}
          >
            <h3 style={{ fontFamily: 'Outfit', fontSize: 18, fontWeight: 700, color: C.text, margin: 0 }}>
              {modalMode === 'add' ? 'Register New FL Client' : `Edit Client: ${formData.id}`}
            </h3>

            {modalMode === 'add' && (
              <div>
                <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Client ID</label>
                <input
                  required value={formData.id}
                  onChange={e => setFormData({ ...formData, id: e.target.value })}
                  style={inputStyle} placeholder="client_011"
                />
              </div>
            )}

            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Node / Facility Name</label>
              <input
                required value={formData.name}
                onChange={e => setFormData({ ...formData, name: e.target.value })}
                style={inputStyle} placeholder="General Hospital Clinic Node"
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>CPU Cores</label>
                <input
                  type="number" min="1" max="64" value={formData.cpu_cores}
                  onChange={e => setFormData({ ...formData, cpu_cores: parseInt(e.target.value) || 2 })}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>RAM (GB)</label>
                <input
                  type="number" min="1" max="512" value={formData.ram_gb}
                  onChange={e => setFormData({ ...formData, ram_gb: parseFloat(e.target.value) || 4 })}
                  style={inputStyle}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Network Latency (ms)</label>
                <input
                  type="number" min="1" max="1000" value={formData.network_latency_ms}
                  onChange={e => setFormData({ ...formData, network_latency_ms: parseFloat(e.target.value) || 50 })}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Dataset Size</label>
                <input
                  type="number" min="10" max="100000" value={formData.dataset_size}
                  onChange={e => setFormData({ ...formData, dataset_size: parseInt(e.target.value) || 500 })}
                  style={inputStyle}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Data Quality (0 - 1)</label>
                <input
                  type="number" step="0.05" min="0" max="1" value={formData.data_quality}
                  onChange={e => setFormData({ ...formData, data_quality: parseFloat(e.target.value) || 0.8 })}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Reliability (0 - 1)</label>
                <input
                  type="number" step="0.05" min="0" max="1" value={formData.reliability_prior}
                  onChange={e => setFormData({ ...formData, reliability_prior: parseFloat(e.target.value) || 0.9 })}
                  style={inputStyle}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
              <button
                type="button" onClick={() => setShowModal(false)}
                style={{
                  flex: 1, padding: '10px', borderRadius: 8, border: `1px solid ${C.border}`,
                  background: 'transparent', color: C.subtle, fontFamily: 'Outfit', cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="submit" disabled={submitting}
                style={{
                  flex: 1, padding: '10px', borderRadius: 8, border: 'none',
                  background: C.lime, color: C.bg, fontFamily: 'Outfit', fontWeight: 700, cursor: 'pointer'
                }}
              >
                {submitting ? 'Saving...' : 'Save Client'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Modal: Seed / Generate Clients ───────────────────────────────────── */}
      {showSeedModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(5, 3, 14, 0.85)', backdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999
        }}>
          <div style={{
            background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16,
            padding: 24, maxWidth: 380, width: '90%', display: 'flex', flexDirection: 'column', gap: 14
          }}>
            <h3 style={{ fontFamily: 'Outfit', fontSize: 18, fontWeight: 700, color: C.text, margin: 0 }}>
              Generate Heterogeneous Clients
            </h3>
            <p style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted, margin: 0 }}>
              Generates realistic clinical edge nodes directly into the PostgreSQL database.
            </p>

            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Number of Clients</label>
              <input
                type="number" min="2" max="50" value={seedCount}
                onChange={e => setSeedCount(e.target.value)}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Hardware & Network Profile</label>
              <select value={seedProfile} onChange={e => setSeedProfile(e.target.value)} style={{ ...selectStyle, width: '100%' }}>
                <option value="mixed">Mixed (Realistic Clinical Spread)</option>
                <option value="reliable">Reliable (High Compute / Low Latency)</option>
                <option value="flaky">Flaky (Edge Mobile / Unstable)</option>
              </select>
            </div>

            <div>
              <label style={{ fontFamily: 'Outfit', fontSize: 12, color: C.muted }}>Random Seed</label>
              <input
                type="number" value={seedValue}
                onChange={e => setSeedValue(e.target.value)}
                style={inputStyle}
              />
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
              <button
                type="button" onClick={() => setShowSeedModal(false)}
                style={{
                  flex: 1, padding: '10px', borderRadius: 8, border: `1px solid ${C.border}`,
                  background: 'transparent', color: C.subtle, fontFamily: 'Outfit', cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSeed} disabled={seeding}
                style={{
                  flex: 1, padding: '10px', borderRadius: 8, border: 'none',
                  background: C.violet, color: '#fff', fontFamily: 'Outfit', fontWeight: 700, cursor: 'pointer'
                }}
              >
                {seeding ? 'Generating...' : 'Seed Clients'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
