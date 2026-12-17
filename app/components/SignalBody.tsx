'use client';

import { Fragment, useState, type ReactNode } from 'react';

// Visar signalens information snyggt: text med rubriker/punktlistor/fetstil/länkar, JSON som
// nyckel–värde, och strukturerad information (details) som en lista med fält. Långt innehåll fälls ihop.

const URL_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  // **fet** och [text](länk) först, sedan råa länkar.
  const parts = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g);
  parts.forEach((p, i) => {
    const k = `${key}-${i}`;
    if (/^\*\*[^*]+\*\*$/.test(p)) { out.push(<b key={k}>{p.slice(2, -2)}</b>); return; }
    const md = p.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (md) { out.push(<a key={k} href={md[2]} target="_blank" rel="noreferrer">{md[1]}</a>); return; }
    p.split(URL_RE).forEach((q, j) => {
      if (!q) return;
      out.push(/^https?:\/\//.test(q)
        ? <a key={`${k}-${j}`} href={q} target="_blank" rel="noreferrer">{shortUrl(q)}</a>
        : <Fragment key={`${k}-${j}`}>{q}</Fragment>);
    });
  });
  return out;
}

const shortUrl = (u: string) => { try { const x = new URL(u); return x.hostname.replace(/^www\./, '') + (x.pathname.length > 1 ? x.pathname.slice(0, 40) + (x.pathname.length > 40 ? '…' : '') : ''); } catch { return u; } };

/** Enkel och säker markdown-liknande rendering (ingen HTML tolkas). */
function Text({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];
  const flushPara = () => { if (para.length) { blocks.push(<p key={`p${blocks.length}`}>{inline(para.join(' '), `p${blocks.length}`)}</p>); para = []; } };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}>{inline(it, `l${blocks.length}-${i}`)}</li>);
    blocks.push(list.ordered ? <ol key={`o${blocks.length}`}>{items}</ol> : <ul key={`u${blocks.length}`}>{items}</ul>);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flushPara(); flushList(); continue; }
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) { flushPara(); flushList(); blocks.push(<h5 key={`h${blocks.length}`}>{inline(h[1], `h${blocks.length}`)}</h5>); continue; }
    const b = line.match(/^[-*•–]\s+(.*)$/);
    const o = line.match(/^\d+[.)]\s+(.*)$/);
    if (b || o) {
      flushPara();
      const ordered = Boolean(o);
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((b ?? o)![1]);
      continue;
    }
    const kv = line.match(/^([A-Za-zÅÄÖåäö][\wÅÄÖåäö /&()-]{1,40}):\s+(.+)$/);
    if (kv && !/^https?$/i.test(kv[1])) { flushPara(); flushList(); blocks.push(<div key={`k${blocks.length}`} className="sb-kv"><span>{kv[1]}</span><span>{inline(kv[2], `k${blocks.length}`)}</span></div>); continue; }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return <>{blocks}</>;
}

const humanKey = (k: string) => {
  const last = k.split('.').filter((x) => !/^\d+$/.test(x)).slice(-2).join(' ');
  const s = last.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : k;
};

function Value({ v, depth }: { v: unknown; depth: number }): ReactNode {
  if (v == null || v === '') return <span className="muted">–</span>;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return v.toLocaleString('sv-SE');
  if (typeof v === 'string') {
    if (/^https?:\/\/\S+$/.test(v)) return <a href={v} target="_blank" rel="noreferrer">{shortUrl(v)}</a>;
    if (/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(v)) return new Date(v).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
    return v.includes('\n') || v.length > 160 ? <div className="sb-text"><Text text={v} /></div> : inline(v, 'v');
  }
  if (Array.isArray(v)) {
    if (!v.length) return <span className="muted">–</span>;
    if (v.every((x) => x == null || typeof x !== 'object')) return v.length <= 6 && v.every((x) => String(x).length < 40)
      ? <span className="sb-chips">{v.map((x, i) => <span key={i} className="sb-chip">{String(x)}</span>)}</span>
      : <ul>{v.map((x, i) => <li key={i}><Value v={x} depth={depth + 1} /></li>)}</ul>;
    return <div className="sb-list">{v.slice(0, 50).map((x, i) => <div key={i} className="sb-item"><Value v={x} depth={depth + 1} /></div>)}</div>;
  }
  if (typeof v === 'object') return depth > 4 ? <code>{JSON.stringify(v).slice(0, 300)}</code> : <Fields obj={v as Record<string, unknown>} depth={depth + 1} />;
  return String(v);
}

function Fields({ obj, depth = 0 }: { obj: Record<string, unknown>; depth?: number }) {
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length));
  if (!entries.length) return null;
  return (
    <dl className={`sb-fields${depth ? ' nested' : ''}`}>
      {entries.map(([k, v]) => (
        <Fragment key={k}>
          <dt>{humanKey(k)}</dt>
          <dd><Value v={v} depth={depth} /></dd>
        </Fragment>
      ))}
    </dl>
  );
}

function parseJson(s: string): Record<string, unknown> | null {
  const t = s.trim();
  if (!/^[[{]/.test(t)) return null;
  try { const j = JSON.parse(t); return j && typeof j === 'object' ? (Array.isArray(j) ? { items: j } : j) : null; } catch { return null; }
}

export function SignalBody({ summary, details, collapsed = 220 }: { summary?: string | null; details?: Record<string, unknown> | null; collapsed?: number }) {
  const [open, setOpen] = useState(false);
  const json = summary ? parseJson(summary) : null;
  const text = json ? null : summary?.trim() || null;
  const size = (text?.length ?? 0) + (json || details ? JSON.stringify(json ?? {}).length + JSON.stringify(details ?? {}).length : 0);
  if (!text && !json && !details) return null;
  const long = size > 600;
  return (
    <div className="sb">
      <div className={`sb-body${long && !open ? ' clamped' : ''}`} style={long && !open ? { maxHeight: collapsed } : undefined}>
        {text && <div className="sb-text"><Text text={text} /></div>}
        {json && <Fields obj={json} />}
        {details && Object.keys(details).length > 0 && <Fields obj={details} />}
      </div>
      {long && <button type="button" className="sb-more" onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button>}
    </div>
  );
}
