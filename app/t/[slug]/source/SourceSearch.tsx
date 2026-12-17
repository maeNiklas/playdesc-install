'use client';

import { useState, type ReactNode } from 'react';
import { deleteSourceSearch, runSourceSearch, type SourceResult } from './actions';

const EXAMPLES = [
  'Swedish SaaS companies with 50–500 employees that raised funding in the last 3 months',
  'New CFOs appointed at Nordic manufacturing companies in the last 30 days (search LinkedIn and news)',
  'Companies in Finland hiring FP&A or controllers right now – check job boards',
];
const CRM_EXAMPLE = 'Which companies in our CRM have a CFO or finance director, and who are they?';

// Minimal, säker markdown-rendering (rubriker, punktlistor, fetstil, länkar) utan innerHTML.
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|(https?:\/\/[^\s)]+)/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<a key={`${key}-${i++}`} href={m[2]} target="_blank" rel="noreferrer">{m[1]}</a>);
    else if (m[3]) out.push(<b key={`${key}-${i++}`}>{m[3]}</b>);
    else if (m[4]) out.push(<a key={`${key}-${i++}`} href={m[4]} target="_blank" rel="noreferrer">{m[4].replace(/^https?:\/\//, '').slice(0, 60)}</a>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = (k: number) => { if (list.length) { blocks.push(<ul key={`ul-${k}`}>{list}</ul>); list = []; } };
  text.split('\n').forEach((raw, k) => {
    const line = raw.trimEnd();
    const h = line.match(/^#{1,4}\s+(.*)/);
    const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    if (h) { flush(k); blocks.push(<h3 key={k}>{inline(h[1], `h${k}`)}</h3>); }
    else if (li) list.push(<li key={k}>{inline(li[1], `l${k}`)}</li>);
    else if (!line.trim()) flush(k);
    else { flush(k); blocks.push(<p key={k}>{inline(line, `p${k}`)}</p>); }
  });
  flush(-1);
  return <div className="src-md">{blocks}</div>;
}

function Result({ r, slug, onDelete }: { r: SourceResult; slug: string; onDelete?: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="card src-result">
      <div className="src-q">
        <div><span className="muted" style={{ fontSize: 12 }}>{new Date(r.created_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })} · {r.provider}</span><div><b>{r.query}</b></div></div>
        <div className="acts">
          <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(r.text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {} }}>{copied ? 'Copied' : 'Copy'}</button>
          {r.id && onDelete && <button className="btn" onClick={async () => { await deleteSourceSearch(slug, r.id!); onDelete(); }}>Delete</button>}
        </div>
      </div>
      <Markdown text={r.text} />
      {r.sources.length > 0 && (
        <details className="src-sources" open={r.sources.length <= 8}>
          <summary>{r.sources.length} source{r.sources.length > 1 ? 's' : ''}</summary>
          <ol>{r.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title || s.url.replace(/^https?:\/\//, '')}</a></li>)}</ol>
        </details>
      )}
    </div>
  );
}

export function SourceSearch({ slug, enabled, provider, crm, history }: { slug: string; enabled: boolean; provider: string | null; crm: string | null; history: SourceResult[] }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<SourceResult[]>(history);
  const [web, setWeb] = useState(true);
  const [inCrm, setInCrm] = useState(false);
  async function search() {
    if (!q.trim() || busy) return;
    setBusy(true); setError('');
    const res = await runSourceSearch(slug, q, { web, crm: inCrm && Boolean(crm) });
    setBusy(false);
    if (res.error) return setError(res.error);
    if (res.result) { setResults([res.result, ...results]); setQ(''); }
  }
  return (
    <>
      <div className="src-box">
        <textarea value={q} onChange={(e) => setQ(e.target.value)} disabled={!enabled || busy} autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) search(); }}
          placeholder="What do you want to find, and where? E.g. “Nordic fintech companies that hired a new Head of Sales in the last month – check LinkedIn, Breakit and press releases”" />
        <div className="src-bar">
          <div className="src-where">
            <span className="muted" style={{ fontSize: 12 }}>Search in</span>
            <label className={`src-chip${web ? ' on' : ''}`}><input type="checkbox" checked={web} onChange={(e) => setWeb(e.target.checked)} disabled={!enabled || busy} />🌐 Web</label>
            <label className={`src-chip${inCrm ? ' on' : ''}${crm ? '' : ' off'}`} title={crm ? `Search records in ${crm}` : 'Connect Attio or HubSpot under Settings → Integrations'}>
              <input type="checkbox" checked={inCrm} onChange={(e) => setInCrm(e.target.checked)} disabled={!enabled || busy || !crm} />🗂 {crm ?? 'CRM (not connected)'}
            </label>
          </div>
          <button className="btn-primary" onClick={search} disabled={!enabled || busy || !q.trim() || (!web && !inCrm)}>{busy ? 'Searching… (can take up to a minute)' : 'Search'}</button>
        </div>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: -8 }}>
        {enabled ? <>Uses your connected {provider} account, your Context and “What to listen for” · ⌘/Ctrl + Enter to search</> : 'Connect ChatGPT or Claude under Settings → Integrations to search.'}
      </div>
      {error && <div className="notice err">{error}</div>}
      {!results.length && enabled && (
        <div className="src-examples">
          <span className="muted" style={{ fontSize: 12 }}>Try for example:</span>
          {EXAMPLES.map((e) => <button key={e} className="pill" onClick={() => { setQ(e); setWeb(true); }}>{e}</button>)}
          {crm && <button className="pill" onClick={() => { setQ(CRM_EXAMPLE); setWeb(false); setInCrm(true); }}>{CRM_EXAMPLE}</button>}
        </div>
      )}
      {results.map((r, i) => <Result key={r.id ?? i} r={r} slug={slug} onDelete={() => setResults(results.filter((x) => x !== r))} />)}
    </>
  );
}
