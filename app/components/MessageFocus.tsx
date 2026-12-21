'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { MessageExplanation, MessageRef, SourceItem } from '@/lib/message-refs';
import { Layer } from './Layer';

export type MessagePart = { key: string; label: string; value: string; kind: 'subject' | 'text'; max?: number };
const ICON: Record<SourceItem['kind'], string> = { signal: '⚡', email: '✉', crm: '🗂', web: '🌐', linkedin: 'in', activity: '🕒', record: '🏢', context: '📘', research: '✦' };
const day = (s: string) => { const d = new Date(s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };

// Samma text förklaras bara en gång, även om man byter flik fram och tillbaka.
const cache = new Map<string, Promise<MessageExplanation | { error: string }>>();
function explain(slug: string, contactId: string, texts: Record<string, string>, force = false) {
  const key = JSON.stringify([slug, contactId, texts]);
  if (force) cache.delete(key);
  let p = cache.get(key);
  if (!p) {
    p = fetch('/api/message-sources', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, contactId, texts }) })
      .then(async (r) => { if (!r.ok) throw new Error(`Error ${r.status}`); return r.json(); })
      .catch((e) => ({ error: String(e?.message ?? e) }))
      .then((r) => { if ('error' in r) cache.delete(key); return r; });
    cache.set(key, p);
  }
  return p;
}

/**
 * Ett meddelande i fokus: stor läsbar text med numrerade markeringar, och bredvid var varje uppgift kommer ifrån.
 * `version` byts när ett nytt utkast har skrivits – då hämtas källorna på nytt.
 */
export function MessageFocus({ slug, contactId, channel, to, parts, onChange, version, disabled, header, actions, startLarge, explainable = true }: {
  slug: string; contactId: string; channel: 'email' | 'linkedin'; to: string; parts: MessagePart[]; onChange: (key: string, value: string) => void;
  version: string; disabled?: boolean; header?: ReactNode; actions?: ReactNode; startLarge?: boolean; explainable?: boolean;
}) {
  const [exp, setExp] = useState<MessageExplanation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [large, setLarge] = useState(Boolean(startLarge));
  const run = useRef(0);
  const latest = useRef(parts);
  latest.current = parts;

  const load = useCallback((force = false) => {
    const texts = Object.fromEntries(latest.current.filter((p) => p.value.trim()).map((p) => [p.key, p.value]));
    if (!Object.keys(texts).length) return;
    const n = ++run.current;
    setLoading(true); setErr(null); setExp(null);
    explain(slug, contactId, texts, force).then((r) => {
      if (n !== run.current) return;
      setLoading(false);
      if ('error' in r) setErr(r.error); else setExp(r);
    });
  }, [slug, contactId]);
  useEffect(() => { setEditing(null); setOpen(null); if (explainable) load(); }, [version, load, explainable]);

  const refs = exp?.refs ?? [];
  const live = (r: MessageRef) => Boolean(parts.find((p) => p.key === r.field)?.value.includes(r.quote));
  const changed = refs.some((r) => !live(r));
  const missing = refs.filter((r) => live(r) && !r.sources.length).length;
  const closeSource = useCallback(() => setOpen(null), []);
  const closeLarge = useCallback(() => setLarge(false), []);

  const body = (
    <div className="mf">
      {header}
      <div className="mf-grid">
        <article className={`mf-paper ${channel} ${disabled ? 'done' : ''}`}>
          <div className="mf-to"><span className={`mf-ch ${channel}`}>{channel === 'email' ? '✉' : 'in'}</span><span className="muted">To</span> <b>{to}</b>
            {!large && <button type="button" className="mf-large" onClick={() => setLarge(true)}>⤢ Large view</button>}
          </div>
          {parts.map((p) => (
            <section key={p.key} className={`mf-part ${p.kind}`}>
              <div className="mf-lbl"><span>{p.label}{p.max ? ` · ${p.value.length}/${p.max}` : ''}</span>
                {!disabled && <button type="button" className="mf-edit" onClick={() => setEditing(editing === p.key ? null : p.key)}>{editing === p.key ? '✓ Done' : '✎ Edit'}</button>}
              </div>
              {editing === p.key
                ? <Editor part={p} onChange={(v) => onChange(p.key, v)} />
                : <div className="mf-text" onDoubleClick={() => !disabled && setEditing(p.key)}>{p.value.trim()
                  ? <Marked text={p.value} refs={refs.map((r, i) => ({ r, i })).filter((x) => x.r.field === p.key)} hover={hover} setHover={setHover} onOpen={setOpen} />
                  : <span className="muted">Empty – click Edit to write.</span>}</div>}
            </section>
          ))}
          {actions && <div className="mf-actions">{actions}</div>}
        </article>

        {explainable && (
          <aside className="mf-side" aria-label="Where the information comes from">
            <h4>Why it says this</h4>
            {loading && <div className="mf-wait"><i /><i /><i /><span className="muted">Finding the source of every statement…</span></div>}
            {err && <div className="muted">The sources could not be fetched ({err}). <button type="button" className="mf-linkbtn" onClick={() => load(true)}>Try again</button></div>}
            {exp?.why && <p className="mf-why">{exp.why}</p>}
            {missing > 0 && <div className="mf-warn">⚠ {missing} statement{missing > 1 ? 's have' : ' has'} no source – check before you send.</div>}
            {refs.length > 0 && (
              <ol className="mf-refs">
                {refs.map((r, i) => live(r) && (
                  <li key={i}>
                    <button type="button" className={`mf-ref ${r.sources.length ? '' : 'none'} ${hover === i ? 'on' : ''}`} onClick={() => setOpen(i)} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                      <span className="mf-n">{i + 1}</span>
                      <span className="mf-rt"><b>“{r.quote}”</b><span>{r.explain}</span>
                        <em>{r.sources.length ? <>{[...new Set(r.sources.map((s) => { const src = exp!.sources.find((x) => x.id === s.id)!; return `${ICON[src.kind]} ${src.label}${src.at ? `, ${day(src.at)}` : ''}`; }))].join(' · ')} – open source →</> : '⚠ No source found'}</em>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {exp && !refs.length && <p className="muted">The message makes no factual statements that need a source.</p>}
            {exp && <div className="mf-foot muted">{changed && 'You have changed the text. '}<button type="button" className="mf-linkbtn" onClick={() => load(true)}>↻ Check sources again</button></div>}
          </aside>
        )}
      </div>
    </div>
  );

  return (
    <>
      {large ? <div className="mf-placeholder muted">The message is open in large view.</div> : body}
      {large && <Layer wide title={channel === 'email' ? 'Email' : 'LinkedIn message'} subtitle={`To ${to}`} onClose={closeLarge}>{body}</Layer>}
      {open != null && refs[open] && <SourceLayer r={refs[open]} n={open + 1} sources={exp!.sources} onClose={closeSource} />}
    </>
  );
}

function Editor({ part, onChange }: { part: MessagePart; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 4}px`; } }, [part.value]);
  if (part.kind === 'subject') return <input className="mf-input subject" autoFocus aria-label={part.label} value={part.value} onChange={(e) => onChange(e.target.value)} />;
  return <textarea ref={ref} className="mf-input" autoFocus aria-label={part.label} maxLength={part.max} value={part.value} onChange={(e) => onChange(e.target.value)} />;
}

/** Texten med klickbara, numrerade markeringar. */
function Marked({ text, refs, hover, setHover, onOpen }: { text: string; refs: { r: MessageRef; i: number }[]; hover: number | null; setHover: (i: number | null) => void; onOpen: (i: number) => void }) {
  const hits = refs.map(({ r, i }) => ({ r, i, at: text.indexOf(r.quote) })).filter((h) => h.at >= 0).sort((a, b) => a.at - b.at);
  const out: ReactNode[] = [];
  let pos = 0;
  for (const { r, i, at } of hits) {
    if (at < pos) continue; // överlappar en tidigare markering
    out.push(text.slice(pos, at), (
      <span key={i} role="button" tabIndex={0} className={`mf-mark ${r.sources.length ? '' : 'none'} ${hover === i ? 'on' : ''}`} title={r.sources.length ? 'Show the source' : 'No source found'}
        onClick={() => onOpen(i)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(i); } }}
        onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>{r.quote}<sup>{i + 1}</sup></span>
    ));
    pos = at + r.quote.length;
  }
  out.push(text.slice(pos));
  return <>{out}</>;
}

function SourceLayer({ r, n, sources, onClose }: { r: MessageRef; n: number; sources: SourceItem[]; onClose: () => void }) {
  return (
    <Layer title={<>{n}. “{r.quote}”</>} subtitle={r.explain} onClose={onClose}>
      {!r.sources.length && <div className="mf-warn">⚠ Nothing in your signals, research, CRM, mailbox or Context supports this. Check it yourself or remove it before you send.</div>}
      {r.sources.map((s) => {
        const src = sources.find((x) => x.id === s.id);
        if (!src) return null;
        return (
          <div key={s.id} className="mf-src">
            <div className="mf-src-h"><span className="mf-kind">{ICON[src.kind]} {src.label}</span>{src.at && <span className="muted">{day(src.at)}</span>}</div>
            <h4>{src.title}</h4>
            {src.note && <div className="muted" style={{ fontSize: 13 }}>{src.note}</div>}
            {s.excerpt ? <blockquote>{s.excerpt}</blockquote> : <div className="muted" style={{ fontSize: 13 }}>The AI points to this source, but no exact passage could be confirmed. Read it below.</div>}
            {src.detail && <details open={!s.excerpt || src.detail.length < 700}><summary>Full text from the source</summary><div className="mf-detail">{src.detail}</div></details>}
            <div className="mf-src-l">
              {src.url && <a className="btn" href={src.url} target="_blank" rel="noreferrer">Open the original ↗</a>}
              {src.href && <Link className="btn" href={src.href} target="_blank">Open in playdesc →</Link>}
            </div>
            {src.links && src.links.length > 0 && <div className="mf-links"><b>Web pages found in the search</b><ul>{src.links.filter((l) => /^https?:/i.test(l.url)).map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer">{l.title || l.url} ↗</a></li>)}</ul></div>}
          </div>
        );
      })}
    </Layer>
  );
}
