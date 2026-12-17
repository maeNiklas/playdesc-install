'use client';

export type ResearchInfo = { used: boolean; ran: boolean; at?: string; verdict?: 'go' | 'caution' | 'stop'; headline?: string; error?: string | null; brief?: unknown; companyId?: string };

const LABEL = { go: 'Good to go', caution: 'Be careful', stop: 'Hold off' } as const;
const when = (d: string) => new Date(d).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Talar om vilken research (alla kopplade system) utkastet bygger på, och delar en nykörd research med "Before you reach out". */
export function shareResearch(r: ResearchInfo | undefined, companyId?: string) {
  const id = companyId ?? r?.companyId;
  if (r?.brief && id && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('playdesc:brief', { detail: { companyId: id, brief: r.brief } }));
}

export function ResearchNote({ r }: { r?: ResearchInfo | null }) {
  if (!r) return null;
  if (!r.used) return <div className="rn rn-none">Written without research from your connected systems{r.error ? ` (${r.error})` : ''}.</div>;
  return (
    <div className={`rn rn-${r.verdict}`}>
      <b>{r.ran ? 'Researched all connected systems now' : `Based on the research from ${when(r.at!)}`}</b>
      {r.verdict && <span className={`rn-v`}> · {LABEL[r.verdict]}</span>}
      {r.headline && <div>{r.headline}</div>}
      {r.verdict === 'stop' && <div><b>The research recommends holding off on contact right now – read “Before you reach out” before sending.</b></div>}
    </div>
  );
}
