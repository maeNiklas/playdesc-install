'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { saveContext, saveContextDoc, scanWebsiteForContext, uploadContextFiles, type ScanResult } from './actions';

type Field = { key: string; label: string; hint: string };

export function ContextForm({ slug, fields, values }: { slug: string; fields: readonly Field[]; values: Record<string, string | undefined> }) {
  const [state, action, pending] = useActionState(saveContext.bind(null, slug), null as null | { error?: string; ok?: string });
  const [scan, scanAction, scanning] = useActionState(scanWebsiteForContext.bind(null, slug), null as null | ScanResult);
  const refs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const websiteRef = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState<string[]>([]);

  // Fyll i fälten med förslagen från skanningen. Inget sparas förrän användaren klickar Spara.
  useEffect(() => {
    if (!scan?.suggestions) return;
    const keys: string[] = [];
    for (const [k, v] of Object.entries(scan.suggestions)) {
      const el = refs.current[k];
      if (el && v) { el.value = v; keys.push(k); }
    }
    if (scan.website && websiteRef.current) websiteRef.current.value = scan.website;
    setFilled(keys);
  }, [scan]);

  const busy = pending || scanning;
  return (
    <form action={action} className="form">
      <label htmlFor="ctx-website">
        Website
        <span style={{ fontWeight: 400 }}>Enter your website and click Scan. The AI reads the site and suggests text for the fields below – nothing is saved until you click Save context.</span>
        <div style={{ display: 'flex', gap: 8 }}>
          <input id="ctx-website" ref={websiteRef} name="website" type="text" inputMode="url" placeholder="https://www.yourcompany.com" defaultValue={values.website ?? ''} maxLength={500} style={{ flex: 1 }} />
          <button type="submit" className="btn" formAction={scanAction} disabled={busy}>{scanning ? 'Scanning…' : 'Scan website'}</button>
        </div>
      </label>
      {scanning && <div className="notice">Reading the website and summarizing your offering. This can take up to a minute…</div>}
      {!scanning && scan?.ok && (
        <div className="notice">
          {scan.ok}
          {scan.sources && scan.sources.length > 0 && (
            <details style={{ marginTop: 6 }}>
              <summary style={{ cursor: 'pointer' }}>Pages read ({scan.sources.length})</summary>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>{scan.sources.map((s) => <li key={s}>{s}</li>)}</ul>
            </details>
          )}
        </div>
      )}
      {!scanning && scan?.error && <div className="notice err">{scan.error}</div>}
      {fields.map((f) => (
        <label key={f.key} htmlFor={`ctx-${f.key}`}>
          {f.label}{filled.includes(f.key) && <span style={{ fontWeight: 400, color: '#7c3aed' }}> · filled in from the website</span>}
          <span style={{ fontWeight: 400 }}>{f.hint}</span>
          <textarea id={`ctx-${f.key}`} ref={(el) => { refs.current[f.key] = el; }} name={f.key} defaultValue={values[f.key] ?? ''} maxLength={5000} style={{ minHeight: 90 }} />
        </label>
      ))}
      <div><button type="submit" className="btn-primary" disabled={busy}>{pending ? 'Saving…' : 'Save context'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}

export function UploadForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(uploadContextFiles.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form">
      <label htmlFor="ctx-files">Markdown files (.md)
        <input id="ctx-files" name="files" type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" multiple required />
      </label>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Uploading…' : 'Upload'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}

const LISTENING_PLACEHOLDER = `# What to listen for

## Strong signals
- New CFO or Head of Finance at a company with 200–2,000 employees
- Funding round over €10M

## Weak signals
- Job ads for controllers or FP&A analysts

## Ignore
- Companies outside the Nordics
- Pure consumer brands`;

const EMAIL_GUIDE_PLACEHOLDER = `# Email instructions

## Tone
- Personal and direct, like a colleague - never salesy
- Use first names; sign off with "Best regards"

## Structure
- Max 80 words, one clear question at the end
- Open with the signal (why we write now), then one line on how we help

## Always
- Mention a relevant customer case when it fits

## Never
- "I hope this finds you well", "synergies", exclamation marks`;

export function ListeningForm(props: { slug: string; content: string; name: string | null }) {
  return <MarkdownDocForm {...props} kind="listening" placeholder={LISTENING_PLACEHOLDER} />;
}
export function EmailGuideForm(props: { slug: string; content: string; name: string | null }) {
  return <MarkdownDocForm {...props} kind="email_guide" placeholder={EMAIL_GUIDE_PLACEHOLDER} />;
}

function MarkdownDocForm({ slug, kind, content, name, placeholder }: { slug: string; kind: 'listening' | 'email_guide'; content: string; name: string | null; placeholder: string }) {
  const [state, action, pending] = useActionState(saveContextDoc.bind(null, slug, kind), null as null | { error?: string; ok?: string });
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f && textRef.current && nameRef.current) { textRef.current.value = await f.text(); nameRef.current.value = f.name; }
  }
  return (
    <form action={action} className="form">
      <input type="hidden" name="name" ref={nameRef} defaultValue={name ?? ''} />
      <label htmlFor={`${kind}-file`}>Upload a .md file (replaces the text below)
        <input id={`${kind}-file`} name="file" type="file" ref={fileRef} accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={onFile} />
      </label>
      <label htmlFor={`${kind}-text`}>Or write/edit directly (Markdown){name && <span style={{ fontWeight: 400 }}>Current file: {name}</span>}
        <textarea id={`${kind}-text`} name="content" ref={textRef} defaultValue={content} placeholder={placeholder}
          style={{ minHeight: 260, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }} />
      </label>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Saving…' : 'Save'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}
