'use client';

import { useState } from 'react';
import { Layer } from './Layer';

const ICON: Record<string, string> = { email: '✉', call: '☎', meeting: '◷', linkedin: 'in', note: '✎', task: '☐', other: '•' };
const LABEL: Record<string, string> = { email: 'Email', call: 'Call', meeting: 'Meeting', linkedin: 'LinkedIn', note: 'Note', task: 'Task', other: 'Activity' };

export type ActivityView = { id: string; type: string; direction: string | null; subject: string | null; note: string | null; outcome: string | null; actor: string | null; occurred_at: string; source: string; contact_name?: string | null };

/** Aktiviteter som kommit från kundens egna system (CRM-synk och API): en kort lista, och allt i ett eget lager. */
export function ActivityList({ items, limit = 3 }: { items: ActivityView[]; limit?: number }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return <div className="muted" style={{ fontSize: 13 }}>No activities from your systems yet.</div>;
  const longNotes = items.some((a) => (a.note?.length ?? 0) > 160);
  return (
    <>
      <Items items={items.slice(0, limit)} clamp />
      {(items.length > limit || longNotes) && (
        <button className="btn sm act-more" onClick={() => setOpen(true)}>
          {items.length > limit ? `Show all ${items.length} activities →` : 'Show full notes →'}
        </button>
      )}
      {open && (
        <Layer title={`Activities from your systems (${items.length})`} subtitle="Everything synced from your CRM and API – all of it is used when drafting messages." onClose={() => setOpen(false)}>
          <Items items={items} />
        </Layer>
      )}
    </>
  );
}

function Items({ items, clamp = false }: { items: ActivityView[]; clamp?: boolean }) {
  return (
    <ul className="acts-list">
      {items.map((a) => (
        <li key={a.id}>
          <span className="act-ico" title={LABEL[a.type] ?? a.type}>{ICON[a.type] ?? '•'}</span>
          <div style={{ minWidth: 0 }}>
            <div className="act-top">
              <b>{a.subject || `${LABEL[a.type] ?? 'Activity'}${a.direction === 'inbound' ? ' (inbound)' : ''}`}</b>
              {a.outcome && <span className="chip c-src">{a.outcome}</span>}
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              {new Date(a.occurred_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              {a.contact_name ? ` · ${a.contact_name}` : ''}{a.actor ? ` · by ${a.actor}` : ''} · {a.source}
            </div>
            {a.note && <div className={`muted act-note${clamp ? '' : ' full'}`}>{a.note}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}
