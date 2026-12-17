import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { buildCallList, listCallLists, resolveCallList } from '@/lib/call-list';
import { siteOrigin } from '@/lib/env';
import { SheetButton } from './SheetButton';
import { CallTable } from './CallTable';
import { getIntegrationWithSecret } from '@/lib/integrations';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const metadata: Metadata = { title: 'Call list – playdesc', robots: { index: false, follow: false } };


export default async function CallListPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ phone?: string }> }) {
  const { token } = await params;
  const onlyPhone = (await searchParams).phone === '1';
  const ref = await resolveCallList(token);
  if (!ref) notFound();
  const { tenant, list } = ref;
  const [allRows, clayIntg, lists] = await Promise.all([
    buildCallList(tenant.id, 150, list?.id ?? null),
    getIntegrationWithSecret(tenant.id, { provider: 'clay' }),
    list ? Promise.resolve(null) : listCallLists(tenant.id),
  ]);
  const clay = Boolean(clayIntg);
  const withPhone = allRows.filter((r) => r.phone).length;
  const rows = onlyPhone ? allRows.filter((r) => r.phone) : allRows;
  const h = await headers();
  const origin = siteOrigin(`https://${h.get('x-forwarded-host') ?? h.get('host')}`);
  const csvBase = `${origin}/call-list/${token}/csv`;
  const csvUrl = onlyPhone ? `${csvBase}?phone=1` : csvBase;
  const updated = new Date().toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', dateStyle: 'medium', timeStyle: 'short' });

  return (
    <main className="cl">
      <style>{CSS}</style>
      <header className="cl-head">
        <div>
          <div className="cl-brand">playdesc</div>
          <h1>{list ? <>Call list – {list.name}</> : <>Call list – {tenant.name}</>}</h1>
          <p className="cl-sub">{list
            ? <>Companies sent to {list.name} from {tenant.name}, ranked by how hot they are and how well they match the ICP. {rows.length} companies · updated {updated}.</>
            : <>Companies worth calling now that have not been sent to a caller yet, ranked by how hot they are (recent buying signals) and how well they match the ICP. {rows.length} companies · updated {updated}.</>}</p>
        </div>
        <div className="cl-actions">
          <a className="cl-btn primary" href={csvUrl} download>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 19h16" /></svg>
            Download CSV
          </a>
          <SheetButton csvUrl={`${csvUrl}${onlyPhone ? '&' : '?'}bom=0`} />
        </div>
      </header>

      {lists && lists.length > 0 && (
        <div className="cl-lists">
          <span className="cl-muted">Sent lists:</span>
          {lists.map((l) => <a key={l.id} href={`/call-list/${l.token}`} target="_blank" rel="noopener noreferrer">{l.name} <span>{l.count}</span></a>)}
        </div>
      )}
      <nav className="cl-filter" aria-label="Filter">
        <a href={`/call-list/${token}`} aria-current={!onlyPhone ? 'page' : undefined}>All <span>{allRows.length}</span></a>
        <a href={`/call-list/${token}?phone=1`} aria-current={onlyPhone ? 'page' : undefined}>☎ With phone number <span>{withPhone}</span></a>
      </nav>
      {rows.length === 0 ? <p className="cl-empty">{onlyPhone ? 'No companies with a phone number yet – show all and use “Enrich phone number”.' : 'No companies to call right now.'}</p> : <CallTable rows={rows} token={token} clay={clay} lists={lists ? lists.map((l) => ({ id: l.id, name: l.name, count: l.count })) : null} />}
      <footer className="cl-foot">Shared from playdesc. Removing a company or person only hides it from this list. Anyone with this link can see and edit the list.</footer>
    </main>
  );
}

const CSS = `
.cl{max-width:1280px;margin:0 auto;padding:32px 24px 48px;box-sizing:border-box}
.cl-head{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap;margin-bottom:20px}
.cl-brand{font-weight:700;font-size:13px;letter-spacing:.02em;color:var(--accent)}
.cl h1{margin:4px 0 6px;font-size:24px;letter-spacing:-.01em}
.cl-sub{margin:0;color:var(--muted);max-width:680px}
.cl-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start;position:relative}
.cl-btn{display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:inherit;font-weight:500;cursor:pointer}
.cl-btn:hover{background:var(--hover)}
.cl-btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.cl-btn.primary:hover{filter:brightness(1.05)}
.cl-hint{flex-basis:100%;max-width:440px;margin-left:auto;font-size:12px;color:var(--muted);background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:10px 12px}
.cl-hint code{display:block;margin-top:6px;font-size:11px;word-break:break-all;color:var(--ink)}
.cl-hint kbd{font:inherit;font-size:11px;border:1px solid var(--line);border-radius:4px;padding:0 4px}
.cl-wrap{border:1px solid var(--line);border-radius:12px;overflow-x:auto;background:var(--bg)}
.cl-table{width:100%;border-collapse:collapse;min-width:1040px}
.cl-table th{text-align:left;font-size:12px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;padding:10px 14px;background:var(--panel);border-bottom:1px solid var(--line);position:sticky;top:0}
.cl-table td{padding:12px 14px;border-bottom:1px solid var(--line);vertical-align:top}
.cl-table tr:last-child td{border-bottom:0}
.cl-table tbody tr:hover{background:var(--hover)}
.cl-rank{font-weight:700;color:var(--muted);width:32px}
.cl-co{font-weight:600}
.cl-dom{font-size:12px}
.cl-name{font-weight:500}
.cl-muted{color:var(--muted);font-size:12px}
.cl-obs{max-width:420px;font-size:13px}
.cl-obs p{margin:0 0 4px}
.cl-obs p:last-child{margin:0;color:var(--muted)}
.cl-contact{display:flex;flex-direction:column;gap:3px;font-size:13px;white-space:nowrap}
.cl-pill{display:inline-block;font-size:12px;font-weight:600;border-radius:999px;padding:2px 9px;margin:0 4px 4px 0;white-space:nowrap}
.cl-pill.fit{background:var(--accent-soft);color:var(--accent)}
.cl-pill.hot{background:#fde8e8;color:#c62828}
.cl-pill.warm{background:#fff4e0;color:#b45309}
.cl-pill.cool{background:#e8f1fd;color:#1d4ed8}
.cl-pill.none{background:var(--hover);color:var(--muted)}
.cl-empty{color:var(--muted)}
.cl-lists{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:12px;font-size:13px}
.cl-lists a{border:1px solid var(--line);border-radius:999px;padding:3px 10px;color:var(--ink);background:var(--bg)}
.cl-lists a:hover{background:var(--hover)}
.cl-lists a span{color:var(--muted);font-size:12px;margin-left:2px}
.cl-send{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel);margin-bottom:10px;font-size:13px}
.cl-send select,.cl-send input{font:inherit;font-size:13px;padding:6px 8px;border:1px solid var(--line);border-radius:7px;background:var(--bg);color:var(--ink)}
.cl-chip{font:inherit;font-size:12px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:999px;padding:3px 10px;cursor:pointer}
.cl-chip:hover{background:var(--hover)}
.cl-sep{width:1px;height:20px;background:var(--line);margin:0 4px}
.cl-btn.sm{padding:6px 12px;font-size:13px}
.cl-btn:disabled{opacity:.5;cursor:default}
.cl-ok{margin-bottom:10px;padding:8px 12px;border-radius:8px;background:#e7f6ee;color:#17663a;font-size:13px}
.cl-check{width:1%}
.cl-table tr.sel td{background:var(--accent-soft)}
.cl-filter{display:inline-flex;gap:4px;padding:3px;border:1px solid var(--line);border-radius:10px;background:var(--panel);margin-bottom:12px}
.cl-filter a{padding:6px 12px;border-radius:7px;color:var(--muted);font-weight:500;font-size:13px}
.cl-filter a:hover{color:var(--ink)}
.cl-filter a[aria-current]{background:var(--bg);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.cl-filter span{margin-left:4px;font-size:12px;color:var(--muted)}
.cl-err{margin-bottom:10px;padding:8px 12px;border-radius:8px;background:#fde8e8;color:#c62828;font-size:13px}
.cl-person{display:flex;gap:6px;align-items:flex-start;justify-content:space-between}
.cl-x{border:0;background:none;color:var(--muted);font-size:18px;line-height:1;cursor:pointer;padding:0 4px;border-radius:5px;opacity:.5}
tr:hover .cl-x{opacity:1}.cl-x:hover{background:var(--hover);color:#c62828}
.cl-act{width:1%;white-space:nowrap}
.cl-del{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);background:var(--bg);color:var(--muted);border-radius:7px;padding:5px 9px;font:inherit;font-size:12px;cursor:pointer}
.cl-del:hover{color:#c62828;border-color:#f3b4b4;background:#fff5f5}
.cl-phone{display:flex;flex-direction:column;gap:2px}
.cl-enrich{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:7px;padding:4px 9px;font:inherit;font-size:12px;cursor:pointer;width:max-content}
.cl-enrich:hover{background:var(--hover)}
.cl-clay{border-radius:4px}
.cl-wait{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.pulse{animation:clpulse 1.2s ease-in-out infinite}@keyframes clpulse{50%{opacity:.35}}
.cl-foot{margin-top:18px;font-size:12px;color:var(--muted)}
@media (prefers-color-scheme:dark){.cl-pill.hot{background:#3a1d1f;color:#ff8a80}.cl-pill.warm{background:#3a2e17;color:#fbbf24}.cl-pill.cool{background:#1b2a44;color:#93c5fd}}
@media (max-width:640px){.cl{padding:20px 16px 32px}.cl h1{font-size:20px}}
`;
