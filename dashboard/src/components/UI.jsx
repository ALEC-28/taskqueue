import React from 'react';
import { AlertCircle, Loader2, Inbox } from 'lucide-react';
import { THEME } from '../theme';

export function Card({ children, style = {}, className = '' }) {
  return (
    <div
      className={className}
      style={{
        background: THEME.surface1,
        border: `1px solid ${THEME.border}`,
        borderRadius: 10,
        padding: 18,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function StatCard({ label, value, sub, accent = THEME.teal, icon: Icon }) {
  return (
    <Card style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 6, borderTop: `2px solid ${accent}70` }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontFamily: 'JetBrains Mono', fontSize: 10, color: THEME.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          {label}
        </span>
        {Icon && <Icon size={14} color={accent} />}
      </div>
      <div style={{ fontFamily: 'JetBrains Mono', fontSize: 24, fontWeight: 700, color: THEME.text, lineHeight: 1.15 }}>
        {value}
      </div>
      {sub && (
        <span style={{ fontFamily: 'Outfit', fontSize: 12, color: THEME.subtle }}>
          {sub}
        </span>
      )}
    </Card>
  );
}

export function StatusBadge({ status }) {
  const s = String(status || 'unknown').toLowerCase();
  const map = {
    done: THEME.emerald,
    active: THEME.emerald,
    available: THEME.emerald,
    ok: THEME.emerald,
    online: THEME.emerald,
    running: THEME.teal,
    busy: THEME.cyan,
    pending: THEME.amber,
    retrying: THEME.amber,
    partial: THEME.amber,
    failed: THEME.rose,
    unhealthy: THEME.rose,
    offline: THEME.muted,
    inactive: THEME.muted,
    blacklisted: THEME.rose,
  };
  const color = map[s] || THEME.subtle;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '2px 8px',
        borderRadius: 4,
        fontSize: 10,
        fontFamily: 'JetBrains Mono',
        fontWeight: 600,
        textTransform: 'uppercase',
        color,
        background: `${color}14`,
        border: `1px solid ${color}35`,
      }}
    >
      <span style={{ width: 5, height: 5, borderRadius: '50%', background: color }} />
      {s}
    </span>
  );
}

export function TerminalPanel({ title = 'system.terminal', children }) {
  return (
    <div style={{
      background: '#05070A',
      border: `1px solid ${THEME.borderLight}`,
      borderRadius: 10,
      overflow: 'hidden',
      fontFamily: 'JetBrains Mono',
      fontSize: 12,
    }}>
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '8px 14px', background: THEME.surface2, borderBottom: `1px solid ${THEME.border}`,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: THEME.rose }} />
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: THEME.amber }} />
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: THEME.emerald }} />
          <span style={{ marginLeft: 8, fontSize: 11, color: THEME.subtle }}>{title}</span>
        </div>
        <span style={{ fontSize: 10, color: THEME.teal }}>LIVE</span>
      </div>
      <div style={{ padding: 14, color: THEME.text, lineHeight: 1.65 }}>
        {children}
      </div>
    </div>
  );
}

export function LoadingState({ message = 'Loading data...' }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 32, color: THEME.subtle, fontFamily: 'JetBrains Mono', fontSize: 12 }}>
      <Loader2 size={15} className="animate-spin" />
      <span>{message}</span>
    </div>
  );
}

export function ErrorBanner({ error, onRetry }) {
  if (!error) return null;
  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        padding: '10px 14px', borderRadius: 8,
        background: `${THEME.rose}12`, border: `1px solid ${THEME.rose}40`,
        color: THEME.rose, fontFamily: 'Outfit', fontSize: 13,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <AlertCircle size={15} />
        <span>{error}</span>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          style={{
            padding: '4px 10px', borderRadius: 6, border: `1px solid ${THEME.rose}50`,
            background: 'transparent', color: THEME.rose, fontFamily: 'JetBrains Mono', fontSize: 11, cursor: 'pointer',
          }}
        >
          RETRY
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title = 'No data available', subtitle }) {
  return (
    <div style={{ padding: 32, textAlign: 'center', color: THEME.muted, fontFamily: 'Outfit' }}>
      <Inbox size={24} style={{ marginBottom: 8, opacity: 0.6 }} />
      <div style={{ fontSize: 13, fontWeight: 600, color: THEME.subtle }}>{title}</div>
      {subtitle && <div style={{ fontSize: 12, marginTop: 4 }}>{subtitle}</div>}
    </div>
  );
}

export function PageIntro({ description }) {
  if (!description) return null;
  return (
    <p style={{ fontFamily: 'Outfit', fontSize: 13, color: THEME.subtle, margin: '0 0 4px', lineHeight: 1.5 }}>
      {description}
    </p>
  );
}

export function ExpandableSection({ title, subtitle, defaultOpen = false, children }) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '13px 18px', background: THEME.surface2, border: 'none',
          borderBottom: open ? `1px solid ${THEME.border}` : 'none',
          color: THEME.text, fontFamily: 'Outfit', fontSize: 14, fontWeight: 600, cursor: 'pointer', textAlign: 'left',
        }}
      >
        <div>
          <span>{title}</span>
          {subtitle && <span style={{ fontSize: 12, fontWeight: 400, color: THEME.muted, marginLeft: 10 }}>{subtitle}</span>}
        </div>
        <span style={{ fontFamily: 'JetBrains Mono', fontSize: 11, color: THEME.teal }}>
          {open ? 'HIDE ▲' : 'SHOW ▼'}
        </span>
      </button>
      {open && <div style={{ padding: 18 }}>{children}</div>}
    </Card>
  );
}
