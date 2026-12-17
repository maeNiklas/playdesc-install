import type { ReactNode } from 'react';

// Gemensamma byggstenar för listsidorna (Contacts, Companies).

const PALETTE = ['#6366f1', '#0ea5e9', '#14b8a6', '#22c55e', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#64748b'];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Två initialer ur ett namn, en e-postadress eller ett bolagsnamn. */
export function initials(name: string | null | undefined) {
  const clean = (name ?? '').replace(/@.*/, '').replace(/[^\p{L}\p{N}\s.'_-]/gu, ' ').trim();
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  const two = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2);
  return two.toUpperCase();
}

export function Avatar({ name, square = false, size = 34 }: { name: string | null | undefined; square?: boolean; size?: number }) {
  const c = PALETTE[hash(name ?? '') % PALETTE.length];
  return (
    <span className={`dir-av${square ? ' sq' : ''}`} aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 65%, #000))` }}>
      {initials(name)}
    </span>
  );
}

export function DirHeader({ icon, color, title, count, subtitle, children }: { icon: string; color: string; title: string; count?: number; subtitle: string; children?: ReactNode }) {
  return (
    <div className="dir-head">
      <div className="dir-title">
        <span className="dir-ico" style={{ background: `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 60%, #000))` }} aria-hidden="true">{icon}</span>
        <div>
          <h1>{title}{count != null && <span className="dir-count">{count.toLocaleString('sv-SE')}</span>}</h1>
          <p className="muted">{subtitle}</p>
        </div>
      </div>
      {children && <div className="dir-tools">{children}</div>}
    </div>
  );
}

export function SearchBox({ name = 'q', value, placeholder }: { name?: string; value: string; placeholder: string }) {
  return (
    <label className="dir-search">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input name={name} defaultValue={value} placeholder={placeholder} aria-label="Search" />
    </label>
  );
}

export function CountBadge({ n, label }: { n: number; label: string }) {
  return <span className={`dir-badge${n ? ' on' : ''}`} title={`${n} ${label}`}>{n}</span>;
}

export const Dash = () => <span className="dir-dash">—</span>;

/** Platshållare medan tabellen hämtas. */
export function TableSkeleton({ rows = 10 }: { rows?: number }) {
  return (
    <div className="dir-card" aria-busy="true" aria-label="Loading">
      <div className="dir-summary"><span className="sk" style={{ width: 120 }} /></div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk-row">
          <span className="sk sk-av" />
          <span style={{ display: 'grid', gap: 6, flex: '0 0 220px' }}><span className="sk" style={{ width: `${60 + ((i * 37) % 35)}%` }} /><span className="sk" style={{ width: '45%', height: 8 }} /></span>
          <span className="sk" style={{ flex: '0 0 140px' }} />
          <span className="sk" style={{ flex: 1, maxWidth: 260 }} />
          <span className="sk" style={{ flex: '0 0 90px', marginLeft: 'auto' }} />
        </div>
      ))}
    </div>
  );
}
