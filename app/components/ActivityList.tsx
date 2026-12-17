const ICON: Record<string, string> = { email: '✉', call: '☎', meeting: '◷', linkedin: 'in', note: '✎', task: '☐', other: '•' };
const LABEL: Record<string, string> = { email: 'Email', call: 'Call', meeting: 'Meeting', linkedin: 'LinkedIn', note: 'Note', task: 'Task', other: 'Activity' };

export type ActivityView = { id: string; type: string; direction: string | null; subject: string | null; note: string | null; outcome: string | null; actor: string | null; occurred_at: string; source: string; contact_name?: string | null };

/** Aktiviteter som kommit från kundens egna system via API:t. */
export function ActivityList({ items, limit = 8 }: { items: ActivityView[]; limit?: number }) {
  if (!items.length) return <div className="muted" style={{ fontSize: 13 }}>No activities from your systems yet.</div>;
  return (
    <ul className="acts-list">
      {items.slice(0, limit).map((a) => (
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
            {a.note && <div className="muted act-note">{a.note}</div>}
          </div>
        </li>
      ))}
      {items.length > limit && <li className="muted" style={{ fontSize: 12 }}>+ {items.length - limit} more</li>}
    </ul>
  );
}
