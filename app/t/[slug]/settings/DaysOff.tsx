'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { HOLIDAYS, nextHoliday, type DayOff } from '@/lib/holidays';
import { addDayOff, removeDayOff, setHolidaysOff } from './actions';

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** Dagar då inget skickas, varken mejl eller LinkedIn. Sparas direkt – hör inte till formulärets spara-knapp. */
export function DaysOff({ slug, canManage, holidays, custom, today }: { slug: string; canManage: boolean; holidays: string[]; custom: DayOff[]; today: string }) {
  const router = useRouter();
  const [picked, setPicked] = useState(holidays);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [label, setLabel] = useState('');
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [busy, start] = useTransition();
  const upcoming = custom.filter((c) => c.to >= today);

  const run = (fn: () => Promise<{ error?: string }>, ok: string, after?: () => void, undo?: () => void) => start(async () => {
    setMsg(null);
    let r: { error?: string };
    try { r = await fn(); } catch (e: any) { r = { error: String(e?.message ?? e) }; }
    if (r.error) { undo?.(); setMsg({ error: r.error }); return; }
    after?.(); setMsg({ ok }); router.refresh();
  });
  const pick = (next: string[]) => { const before = picked; setPicked(next); run(() => setHolidaysOff(slug, next), 'Holidays saved', undefined, () => setPicked(before)); };
  const add = () => {
    if (!from) return setMsg({ error: 'Choose a date.' });
    run(() => addDayOff(slug, { from, to: to || from, label }), 'Day off added', () => { setFrom(''); setTo(''); setLabel(''); });
  };
  // Enter i fälten ska lägga till dagen, inte spara hela formuläret runt omkring.
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  const sorted = [...HOLIDAYS].map((h) => ({ ...h, next: nextHoliday(h, today) })).sort((a, b) => a.next.localeCompare(b.next));

  return (
    <div className="card">
      <h2 style={{ margin: 0 }}>🗓 Days off – nothing is sent</h2>
      <p className="muted" style={{ margin: '4px 0 14px' }}>No emails and no LinkedIn requests, messages or replies leave playdesc on these days. What was planned waits and goes out on the next allowed day. Changes here are saved right away.</p>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
        <b style={{ fontSize: 14 }}>Swedish holidays <span className="muted" style={{ fontWeight: 400 }}>– every year</span></b>
        {canManage && <span style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn" disabled={busy || picked.length === HOLIDAYS.length} onClick={() => pick(HOLIDAYS.map((h) => h.key))}>Select all</button>
          <button type="button" className="btn" disabled={busy || !picked.length} onClick={() => pick([])}>Clear</button>
        </span>}
      </div>
      <div className="do-hol">
        {sorted.map((h) => {
          const on = picked.includes(h.key);
          return (
            <label key={h.key} className={on ? 'on' : ''}>
              <input type="checkbox" checked={on} disabled={busy || !canManage} onChange={() => pick(on ? picked.filter((k) => k !== h.key) : [...picked, h.key])} />
              <span>{h.name}<small className="muted">{fmt(h.next)}</small></span>
            </label>
          );
        })}
      </div>

      <b style={{ fontSize: 14, display: 'block', margin: '18px 0 8px' }}>Other days and periods</b>
      {canManage && <div className="do-add" onKeyDown={onEnter}>
        <label>First day<input type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Last day (optional)<input type="date" value={to} min={from || today} onChange={(e) => setTo(e.target.value)} /></label>
        <label style={{ flex: 1, minWidth: 180 }}>Reason (optional)<input type="text" value={label} maxLength={80} placeholder="E.g. summer holiday, bridge day" onChange={(e) => setLabel(e.target.value)} /></label>
        <button type="button" className="btn-primary" disabled={busy || !from} onClick={add}>Add</button>
      </div>}
      {upcoming.length ? (
        <ul className="do-list">
          {upcoming.map((c) => (
            <li key={c.id}>
              <span><b>{fmt(c.from)}{c.to !== c.from ? ` – ${fmt(c.to)}` : ''}</b>{c.label && <span className="muted"> · {c.label}</span>}</span>
              {canManage && <button type="button" className="btn" disabled={busy} aria-label={`Remove ${fmt(c.from)}`} onClick={() => run(() => removeDayOff(slug, c.id), 'Day off removed')}>Remove</button>}
            </li>
          ))}
        </ul>
      ) : <p className="muted" style={{ margin: '10px 0 0', fontSize: 13 }}>No other days added.</p>}
      <div role="status" style={{ minHeight: 20, marginTop: 10 }}>
        {busy ? <span className="muted">Saving…</span> : msg?.ok ? <span className="saved-rule">✓ {msg.ok}</span> : msg?.error ? <span className="notice err" style={{ margin: 0 }}>{msg.error}</span> : null}
      </div>
    </div>
  );
}
