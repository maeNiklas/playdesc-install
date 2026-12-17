'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { FieldMap, IntakeSettings, MapKey } from '@/lib/intake';
import { saveIntakeSettings, saveWebhookMapping } from './actions';

const MAP_KEYS: [MapKey, string, string][] = [
  ['company_name', 'Company name', 'company_name'], ['company_domain', 'Company domain / website', 'company_domain'],
  ['contact_name', 'Person name', 'contact_name'], ['contact_email', 'Person email', 'contact_email'],
  ['contact_linkedin', 'Person LinkedIn URL', 'contact_linkedin'], ['contact_title', 'Person job title', 'contact_title'],
  ['signal_date', 'Signal date', 'signal_date'], ['signal_title', 'Signal title', 'signal_title'],
  ['signal_summary', 'Signal information (text)', 'signal_summary'], ['signal_url', 'Signal link', 'signal_url'], ['signal_type', 'Signal type', 'signal_type'],
];

export type ChannelStat = { key: 'webhook' | 'api' | 'mcp'; label: string; what: string; setup: string; setupLabel: string; week: number; last: string | null };

export function ChannelsCard({ slug, settings, stats }: { slug: string; settings: IntakeSettings; stats: ChannelStat[] }) {
  const router = useRouter();
  const [s, setS] = useState(settings);
  const [busy, setBusy] = useState<string | null>(null);
  async function toggle(k: ChannelStat['key']) {
    const next = { ...s, channels: { ...s.channels, [k]: !s.channels[k] } };
    if (s.channels[k] && !confirm(`Turn off ${stats.find((x) => x.key === k)?.label}? Signals sent that way will be rejected (and shown under Incoming signals → Rejected).`)) return;
    setBusy(k); setS(next);
    await saveIntakeSettings(slug, next); setBusy(null); router.refresh();
  }
  return (
    <div className="intake-channels">
      {stats.map((c) => (
        <div key={c.key} className={`intake-ch${s.channels[c.key] ? '' : ' off'}`}>
          <div className="intake-ch-top">
            <b>{c.label}</b>
            <label className="switch" title={s.channels[c.key] ? 'On' : 'Off'}>
              <input type="checkbox" checked={s.channels[c.key]} disabled={busy === c.key} onChange={() => toggle(c.key)} />
              <span>{s.channels[c.key] ? 'On' : 'Off'}</span>
            </label>
          </div>
          <p className="muted">{c.what}</p>
          <div className="intake-ch-foot">
            <span className="muted">{c.week} received last 7 days{c.last ? ` · last ${c.last}` : ''}</span>
            <Link href={c.setup}>{c.setupLabel} →</Link>
          </div>
        </div>
      ))}
    </div>
  );
}

export function MatchingCard({ slug, settings }: { slug: string; settings: IntakeSettings }) {
  const router = useRouter();
  const [s, setS] = useState(settings);
  const [msg, setMsg] = useState<string | null>(null);
  const set = (patch: Partial<IntakeSettings['match']>) => setS({ ...s, match: { ...s.match, ...patch } });
  async function save() {
    const r = await saveIntakeSettings(slug, s);
    setMsg('error' in r && r.error ? r.error : 'Saved.'); router.refresh();
  }
  return (
    <div className="intake-rules">
      <div>
        <h3>Company</h3>
        <label className="chk"><input type="checkbox" checked disabled /> <span><b>Domain</b> (e.g. acme.se) – always on, a domain belongs to one company</span></label>
        <label className="chk"><input type="checkbox" checked={s.match.company_name} onChange={(e) => set({ company_name: e.target.checked })} />
          <span><b>Exact company name</b> – used when there is no domain match. Only matches a company that has no domain or the same domain; “Acme AB” with acme.se is never merged with “Acme AB” on acme.com.</span></label>
      </div>
      <div>
        <h3>Person</h3>
        <label className="chk"><input type="checkbox" checked={s.match.contact_email} onChange={(e) => set({ contact_email: e.target.checked })} /> <span><b>Email address</b></span></label>
        <label className="chk"><input type="checkbox" checked={s.match.contact_linkedin} onChange={(e) => set({ contact_linkedin: e.target.checked })} /> <span><b>LinkedIn URL</b> (www, https and trailing / are ignored)</span></label>
        <label className="chk"><input type="checkbox" checked={s.match.contact_name} onChange={(e) => set({ contact_name: e.target.checked })} />
          <span><b>Name – only at the same company.</b> “Anna Svensson” at Acme is the same person as “Anna Svensson” already registered at Acme, never someone with the same name at another company.</span></label>
      </div>
      <div>
        <h3>Review</h3>
        {([['new_records', 'Review uncertain signals', 'Signals that created a new company or person, or matched only on name, go to Incoming signals → Needs review. Signals matched on domain or email go straight through.'],
          ['all', 'Review every signal', 'Every new signal must be approved or corrected under Incoming signals.'],
          ['off', 'No review', 'Everything goes straight to the Opportunity Desk. You can still correct signals under Incoming signals → All incoming.']] as const).map(([k, l, d]) => (
          <label key={k} className="chk"><input type="radio" name="review" checked={s.review === k} onChange={() => setS({ ...s, review: k })} /> <span><b>{l}</b> – {d}</span></label>
        ))}
      </div>
      <div className="acts"><button className="btn-primary" onClick={save}>Save rules</button>{msg && <span className="muted">{msg}</span>}</div>
    </div>
  );
}

export type HookForMapping = { id: string; name: string; mapping: FieldMap | null; sample: { path: string; sample: string }[]; sampleAt: string | null; preview: Preview | null };
export type Preview = { about: string; company: string | null; person: string | null; date: string | null; title: string | null; type: string | null; details: number; error?: string };

export function MappingCard({ slug, hooks }: { slug: string; hooks: HookForMapping[] }) {
  const [sel, setSel] = useState(hooks[0]?.id ?? '');
  const hook = hooks.find((h) => h.id === sel);
  if (!hooks.length) return <p className="muted" style={{ margin: 0 }}>Create a webhook first (Settings → Webhooks); then you can map its fields here.</p>;
  return (
    <>
      <label className="map-pick">Webhook
        <select value={sel} onChange={(e) => setSel(e.target.value)}>{hooks.map((h) => <option key={h.id} value={h.id}>{h.name}{h.mapping ? ' (mapped)' : ''}</option>)}</select>
      </label>
      {hook && <MappingEditor key={hook.id} slug={slug} hook={hook} />}
    </>
  );
}

function MappingEditor({ slug, hook }: { slug: string; hook: HookForMapping }) {
  const router = useRouter();
  const m = hook.mapping;
  const [about, setAbout] = useState<FieldMap['about']>(m?.about ?? 'auto');
  const [fields, setFields] = useState<Partial<Record<MapKey, string>>>(m?.fields ?? {});
  const [details, setDetails] = useState<string[]>(m?.details ?? []);
  const [all, setAll] = useState(m?.details_all ?? false);
  const [msg, setMsg] = useState<string | null>(null);
  const used = useMemo(() => new Set(Object.values(fields)), [fields]);
  const listId = `paths-${hook.id}`;

  async function save(clear = false) {
    await saveWebhookMapping(slug, hook.id, clear ? null : { about, fields, details, details_all: all });
    setMsg(clear ? 'Mapping removed – standard field names are used.' : 'Saved. New calls are read this way.');
    if (clear) { setAbout('auto'); setFields({}); setDetails([]); setAll(false); }
    router.refresh();
  }

  return (
    <div className="map-ed">
      <datalist id={listId}>{hook.sample.map((p) => <option key={p.path} value={p.path}>{p.sample}</option>)}</datalist>
      <div className="map-row">
        <span className="lbl">Signals from this webhook are about</span>
        <div className="seg">
          {([['auto', 'Decide per signal'], ['company', 'The company'], ['contact', 'A person']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={about === k} onClick={() => setAbout(k)}>{l}</button>
          ))}
        </div>
      </div>
      <p className="muted hint">“Decide per signal” uses a field <code>signal_about</code> (company/contact) if it is sent; otherwise leadership changes are about the person and everything else about the company.</p>

      <div className="map-grid">
        <div className="map-h">playdesc field</div><div className="map-h">Field in the data you send {hook.sample.length ? '' : '(type the name, e.g. person.email)'}</div>
        {MAP_KEYS.map(([k, label, std]) => (
          <div key={k} className="map-pair">
            <label htmlFor={`${hook.id}-${k}`}>{label}</label>
            <input id={`${hook.id}-${k}`} list={listId} value={fields[k] ?? ''} placeholder={`Standard: ${std}`} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />
          </div>
        ))}
      </div>

      <div className="map-details">
        <b>Extra information shown on the signal</b>
        <label className="chk"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> <span>Show <b>all other fields</b> from the data as formatted information</span></label>
        {!all && hook.sample.length > 0 && (
          <div className="map-chips">
            {hook.sample.filter((p) => !used.has(p.path)).map((p) => (
              <label key={p.path} className={`map-chip${details.includes(p.path) ? ' on' : ''}`} title={p.sample}>
                <input type="checkbox" checked={details.includes(p.path)} onChange={(e) => setDetails(e.target.checked ? [...details, p.path] : details.filter((x) => x !== p.path))} />{p.path}
              </label>
            ))}
          </div>
        )}
        {!all && !hook.sample.length && <p className="muted hint">Send one call to the webhook and reload – then you can tick which fields to show.</p>}
      </div>

      {hook.preview && (
        <div className="map-preview">
          <b>Latest call{hook.sampleAt ? ` (${hook.sampleAt})` : ''} read with the saved mapping:</b>
          {hook.preview.error ? <div className="err-text">{hook.preview.error}</div> : (
            <dl className="sb-fields">
              <dt>About</dt><dd>{hook.preview.about}</dd>
              <dt>Company</dt><dd>{hook.preview.company ?? '–'}</dd>
              <dt>Person</dt><dd>{hook.preview.person ?? '–'}</dd>
              <dt>Signal date</dt><dd>{hook.preview.date ?? 'date received'}</dd>
              <dt>Title</dt><dd>{hook.preview.title ?? '–'}</dd>
              <dt>Type</dt><dd>{hook.preview.type ?? '–'}</dd>
              <dt>Extra information</dt><dd>{hook.preview.details} field{hook.preview.details === 1 ? '' : 's'}</dd>
            </dl>
          )}
        </div>
      )}
      <div className="acts">
        <button className="btn-primary" onClick={() => save()}>Save mapping</button>
        {m && <button className="btn" onClick={() => save(true)}>Use standard field names</button>}
        {msg && <span className="muted">{msg}</span>}
      </div>
    </div>
  );
}
