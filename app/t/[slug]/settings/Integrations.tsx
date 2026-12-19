'use client';

import { useActionState, useEffect, useState, useTransition } from 'react';
import { billingUrl, friendlyError } from '@/lib/friendly-error';
import { chooseLinkupAccount, connectIntegration, disconnectIntegration, listAiModels, setAiCredit, setAiModel, setCrmDeleteSync, setCrmSyncFrequency, syncCrmNow } from './actions';

type Provider = 'hubspot' | 'attio' | 'openai' | 'anthropic' | 'linkupapi' | 'clay' | 'slack';
export type IntegrationView = {
  provider: Provider; secret_hint: string | null; config: Record<string, any>;
  last_sync_at: string | null; last_error: string | null; connected_by: string | null; updated_at: string;
};

const INFO: Record<Provider, { label: string; color: string; letter: string; what: string; keyLabel: string; help: React.ReactNode; model?: string }> = {
  hubspot: {
    label: 'HubSpot', color: '#ff7a59', letter: 'H', keyLabel: 'Private App token',
    what: 'Syncs companies, contacts and owners. Emailed/Called is logged as a note on the company.',
    help: <>In HubSpot: <b>Settings → Integrations → Private Apps → Create</b>. Grant the scopes <code>crm.objects.companies.read/write</code>, <code>crm.objects.contacts.read/write</code> and <code>crm.objects.owners.read</code> – and for “Before you reach out” also <code>crm.objects.deals.read</code> plus read access to notes, calls, emails and meetings (or <code>sales-email-read</code>). Copy the access token.</>,
  },
  attio: {
    label: 'Attio', color: '#111827', letter: 'A', keyLabel: 'API key',
    what: 'Syncs companies and people. Emailed/Called is logged as a note on the company.',
    help: <>In Attio: <b>Workspace settings → Developers → Access tokens → Generate</b>. Grant read/write for records and notes, and read for user management.</>,
  },
  openai: {
    label: 'ChatGPT (OpenAI)', color: '#10a37f', letter: 'G', keyLabel: 'OpenAI API key', model: 'gpt-4.1-mini',
    what: 'Writes email drafts and sequences in Opportunity Desk.',
    help: <>Create a key at <b>platform.openai.com → API keys</b>. Usage is billed to the customer’s OpenAI account.</>,
  },
  anthropic: {
    label: 'Claude (Anthropic)', color: '#d97757', letter: 'C', keyLabel: 'Anthropic API key', model: 'claude-sonnet-5-5',
    what: 'Writes email drafts and sequences in Opportunity Desk.',
    help: <>Create a key at <b>console.anthropic.com → API Keys</b>. Usage is billed to the customer’s Anthropic account.</>,
  },
  linkupapi: {
    label: 'LinkupAPI (LinkedIn)', color: '#0a66c2', letter: 'in', keyLabel: 'LinkupAPI key',
    what: 'Finds the right people at a company on LinkedIn and fills in company facts (description, industry, size).',
    help: <>In LinkupAPI (<b>app.linkupapi.com</b>): copy your API key, and connect the LinkedIn account that should run the searches. Usage is billed to the customer’s LinkupAPI credits.</>,
  },
  slack: {
    label: 'Slack', color: '#4a154b', letter: '#', keyLabel: 'Incoming Webhook URL',
    what: 'Posts new signals in a Slack channel, with company, signal, ICP fit and a link to the desk. Any signal can also be sent with “Send to Slack”.',
    help: <>
      In Slack: go to <b>api.slack.com/apps → Create New App → From scratch</b>, pick your workspace, open <b>Incoming Webhooks</b>, turn it on and click
      <b> Add New Webhook to Workspace</b>. Choose the channel (e.g. #signals) and copy the URL – it starts with <code>https://hooks.slack.com/services/</code>.
      A test message is posted when you save.
    </>,
  },
  clay: {
    label: 'Clay', color: '#6d28d9', letter: 'C', keyLabel: 'Clay API key',
    what: 'Adds Clay buttons on people without an email or LinkedIn profile. playdesc runs your Clay functions and fills in what they find.',
    help: <>
      In Clay: <b>Settings → API and CLI → API keys → Create</b> (with the Public API scope) and paste the key here.
      playdesc uses the <b>Work Email</b> function in your workspace (it tries several email providers until one finds a verified address). Credits are used from your Clay workspace.
      <br /><span style={{ fontSize: 12 }}>Advanced: you can paste a Clay table webhook URL instead of an API key.</span>
    </>,
  },
};

const SLACK_MODE_LABELS: Record<string, string> = {
  sensitivity: 'New signals that pass your signal sensitivity (recommended)',
  all: 'All new signals',
  off: 'Only when I click “Send to Slack” on a signal',
};

/** Personen vars LinkedIn-konto används – bara ett konto kopplas. */
function LinkupAccount({ slug, config }: { slug: string; config: any }) {
  const [state, action, pending] = useActionState(chooseLinkupAccount.bind(null, slug), null as null | { ok?: string; error?: string });
  const [changing, setChanging] = useState(false);
  const p = config.profile as { name: string; headline: string | null; url: string | null; picture: string | null } | undefined;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {p ? (
        <div className="li-self">
          {p.picture
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={p.picture} alt="" referrerPolicy="no-referrer" />
            : <span className="li-self-av">{p.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()}</span>}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.name}</a> : p.name}</div>
            {p.headline && <div className="muted li-self-head" title={p.headline}>{p.headline}</div>}
            <div className="muted" style={{ fontSize: 12 }}>LinkedIn account{config.accountEmail ? `: ${config.accountEmail}` : ''} · only this account is connected</div>
          </div>
        </div>
      ) : (
        <div className="notice err">No LinkedIn account is chosen yet. Use your own account – the one with your login email – or enter another one below.</div>
      )}
      {(changing || !p) ? (
        <form action={action} className="acts">
          <input name="account_id" placeholder="LinkedIn account email – empty = your login email" style={{ minWidth: 280 }} />
          <button className="btn-primary" disabled={pending}>{pending ? 'Checking…' : p ? 'Use this account' : 'Use my LinkedIn account'}</button>
          {p && <button type="button" className="btn" onClick={() => setChanging(false)}>Cancel</button>}
        </form>
      ) : (
        <div><button type="button" className="btn" onClick={() => setChanging(true)}>Change LinkedIn account</button></div>
      )}
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </div>
  );
}

function Card({ slug, provider, row, blocked }: { slug: string; provider: Provider; row?: IntegrationView; blocked?: string }) {
  const info = INFO[provider];
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(connectIntegration.bind(null, slug, provider), null as null | { ok?: string; error?: string });
  const [syncMsg, setSyncMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [busy, start] = useTransition();
  const connected = Boolean(row);
  const isCrm = provider === 'hubspot' || provider === 'attio';
  const last = row?.config?.lastSync;

  // AI-fel visas i klartext (t.ex. slut på krediter) i stället för leverantörens råa svar.
  const fe = connected && row?.last_error && (provider === 'openai' || provider === 'anthropic') ? friendlyError(provider, row.last_error) : null;
  return (
    <div className={`intg ${connected ? 'on' : ''}`}>
      <div className="intg-head">
        {provider === 'clay'
          // eslint-disable-next-line @next/next/no-img-element
          ? <img className="intg-logo" src="/brand/clay.jpg" alt="Clay" style={{ background: '#fff', objectFit: 'contain' }} />
          : provider === 'slack' ? <span className="intg-logo" style={{ background: '#fff', border: '1px solid var(--line)' }}><SlackLogo /></span>
          : <span className="intg-logo" style={{ background: info.color }}>{info.letter}</span>}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="intg-name">{info.label}</div>
          <div className="muted" style={{ fontSize: 12 }}>{info.what}</div>
        </div>
        <span className={`status-pill ${connected ? (row?.last_error ? 'warn' : 'ok') : ''}`}>
          {connected ? (row?.last_error ? (fe?.badge ?? 'Error on last run') : 'Connected') : 'Not connected'}
        </span>
      </div>

      {connected && (
        <dl className="fields small">
          {provider !== 'linkupapi' && <><dt>Account</dt><dd>{row!.config.account ?? '–'}</dd></>}
          <dt>Key</dt><dd><code>{row!.secret_hint}</code> · connected by {row!.connected_by}</dd>
          {isCrm && <><dt>Last sync</dt><dd>{row!.last_sync_at ? `${new Date(row!.last_sync_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}${last ? ` · ${last.companies} companies, ${last.contacts} contacts` : ''}` : 'Never – click Sync now'}</dd></>}
          {row!.last_error && !fe && <><dt>Error</dt><dd className="err-text">{row!.last_error}</dd></>}
        </dl>
      )}
      {fe && (
        <div className={`intg-alert ${fe.kind}`}>
          <b>{fe.kind === 'credits' ? '⚠ ' : ''}{fe.title}</b>
          <p>{fe.text}{fe.kind === 'credits' && billingUrl(provider) && <> <a href={billingUrl(provider)!} target="_blank" rel="noreferrer">Top up at {provider === 'openai' ? 'OpenAI' : 'Anthropic'} ↗</a></>}</p>
          <details><summary>Technical details{fe.when ? ` · ${fe.when}` : ''}</summary><code>{row!.last_error}</code></details>
        </div>
      )}

      {connected && provider === 'linkupapi' && <LinkupAccount slug={slug} config={row!.config} />}
      {connected && (provider === 'openai' || provider === 'anthropic') && <AiModel slug={slug} provider={provider} current={row!.config.model ?? info.model ?? ''} />}
      {connected && (provider === 'openai' || provider === 'anthropic') && <AiCredit slug={slug} provider={provider} config={row!.config} />}

      <div className="acts">
        {connected && isCrm && (
          <button className="btn-primary" disabled={busy} onClick={() => start(async () => { setSyncMsg(null); setSyncMsg(await syncCrmNow(slug)); })}>
            {busy ? 'Syncing…' : 'Sync now'}
          </button>
        )}
        {!blocked && <button className="btn" onClick={() => setOpen(!open)}>{connected ? (provider === 'slack' ? 'Change' : 'Replace key') : 'Connect'}</button>}
        {connected && (
          <form action={disconnectIntegration.bind(null, slug, provider)}>
            <button className="btn" onClick={(e) => { if (!window.confirm(`Disconnect ${info.label}?`)) e.preventDefault(); }}>Disconnect</button>
          </form>
        )}
        {blocked && <span className="muted" style={{ fontSize: 12 }}>{blocked}</span>}
      </div>
      {syncMsg?.ok && <div className="notice">{syncMsg.ok}</div>}
      {syncMsg?.error && <div className="notice err">{syncMsg.error}</div>}

      {open && (
        <form action={action} className="form intg-form">
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{info.help}</p>
          <label htmlFor={`k-${provider}`}>{info.keyLabel}
            <input id={`k-${provider}`} name="secret" type="password" autoComplete="off" required={!((provider === 'clay' || provider === 'slack') && connected)} placeholder={(provider === 'clay' || provider === 'slack') && connected ? 'Leave empty to keep the saved one' : provider === 'slack' ? 'https://hooks.slack.com/services/…' : 'Paste the key'} /></label>
          {provider === 'slack' && (
            <>
              <label htmlFor="ch-slack">Channel name (only shown here)
                <input id="ch-slack" name="channel" defaultValue={row?.config?.channel ?? ''} placeholder="#signals" /></label>
              <label htmlFor="mode-slack">Post to Slack
                <select id="mode-slack" name="mode" defaultValue={row?.config?.mode ?? 'sensitivity'}>
                  {Object.entries(SLACK_MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select></label>
            </>
          )}
          {provider === 'clay' && (
            <>
              <p className="muted" style={{ margin: 0, fontSize: 12 }}>The API key and the functions must be in the same Clay workspace. For your own (custom) functions, also turn on <b>API</b> access under <b>Functions → the function → Details</b>. Otherwise Clay answers “Routine not found”.</p>
              <label htmlFor="fn-clay">Email function ID – e.g. “Work Email” (only if asked)
                <input id="fn-clay" name="function_id" defaultValue={row?.config?.routine?.id ?? ''} placeholder="t_… – from the function’s URL in Clay" /></label>
              <label htmlFor="li-clay">LinkedIn function ID – a function that returns the person’s LinkedIn URL
                <input id="li-clay" name="linkedin_function_id" defaultValue={row?.config?.linkedinRoutine?.id ?? ''} placeholder="t_… – e.g. “Enrich Person” (needs an email) or your own “Find LinkedIn URL”" /></label>
              <label htmlFor="ph-clay">Phone function ID – finds a person’s mobile number (optional)
                <input id="ph-clay" name="phone_function_id" defaultValue={row?.config?.phoneRoutine?.id ?? ''} placeholder="Leave empty to use Clay’s “Mobile Phone Number”" /></label>
              <label htmlFor="pe-clay">People function ID – finds people at a company (optional)
                <input id="pe-clay" name="people_function_id" defaultValue={row?.config?.peopleRoutine?.id ?? ''} placeholder="Leave empty to use Clay’s “Find People at Company”" /></label>
            </>
          )}
          {provider === 'linkupapi' && (
            <label htmlFor="acc-linkupapi">Email of your LinkedIn account (optional)
              <input id="acc-linkupapi" name="account_id" placeholder="Leave empty to use the account with your login email" /></label>
          )}
          {info.model && !connected && (
            <label htmlFor={`m-${provider}`}>Model (you can change it from a list once connected)
              <input id={`m-${provider}`} name="model" defaultValue={info.model} /></label>
          )}
          {info.model && connected && <input type="hidden" name="model" value={row?.config?.model ?? info.model} />}
          <div><button className="btn-primary" disabled={pending}>{pending ? 'Testing connection…' : 'Test and save'}</button></div>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>The key is tested, encrypted and never shown again. Only the server can read it.</p>
        </form>
      )}
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </div>
  );
}

/** Välj modell bland de som nyckeln har tillgång till – listan hämtas direkt från OpenAI/Anthropic. */
function AiModel({ slug, provider, current }: { slug: string; provider: 'openai' | 'anthropic'; current: string }) {
  const [models, setModels] = useState<{ id: string; created: number }[] | null>(null);
  const [value, setValue] = useState(current);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [loading, startLoad] = useTransition();
  const [saving, startSave] = useTransition();
  const load = () => startLoad(async () => {
    const r = await listAiModels(slug, provider);
    if (r.error) setMsg({ error: r.error }); else { setModels(r.models ?? []); setMsg(null); }
  });
  useEffect(() => { setValue(current); }, [current]);
  useEffect(load, [slug, provider]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = models && !models.some((m) => m.id === current) ? [{ id: current, created: 0 }, ...models] : models;
  const fmt = (t: number) => (t ? new Date(t * 1000).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '');
  return (
    <div className="ai-credit">
      <label htmlFor={`model-${provider}`}>Model</label>
      <div className="ai-credit-row">
        <select id={`model-${provider}`} value={value} onChange={(e) => { setValue(e.target.value); setMsg(null); }} disabled={!list || saving} style={{ minWidth: 240 }}>
          {!list && <option value={current}>{loading ? 'Loading models…' : current}</option>}
          {list?.map((m) => <option key={m.id} value={m.id}>{m.id}{m.id === current ? ' (in use)' : ''}{m.created ? ` · ${fmt(m.created)}` : ''}</option>)}
        </select>
        <button className="btn-primary" disabled={saving || !list || value === current} onClick={() => startSave(async () => setMsg(await setAiModel(slug, provider, value)))}>
          {saving ? 'Testing…' : 'Use this model'}
        </button>
        <button className="btn" onClick={load} disabled={loading}>{loading ? 'Loading…' : '↻ Refresh list'}</button>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
        {list ? `${list.length} models your key can use, fetched from ${provider === 'openai' ? 'OpenAI' : 'Anthropic'}, newest first.` : 'Fetching the models your key can use…'}
        {' '}The new model is tested with a short call before it is saved.
      </p>
      {msg?.error && <p className="err-text" style={{ margin: 0, fontSize: 12 }}>{msg.error}</p>}
      {msg?.ok && <p className="muted" style={{ margin: 0, fontSize: 12 }}>✓ {msg.ok}</p>}
    </div>
  );
}

/** Hur ofta CRM:et synkas automatiskt. */
/** Saldot hos AI-leverantören, som startsidan räknar ner från. */
function AiCredit({ slug, provider, config }: { slug: string; provider: 'openai' | 'anthropic'; config: any }) {
  const [state, action, pending] = useActionState(setAiCredit.bind(null, slug, provider), null as null | { ok?: string; error?: string });
  const url = provider === 'openai' ? 'https://platform.openai.com/settings/organization/billing/overview' : 'https://console.anthropic.com/settings/billing';
  const set = typeof config?.creditBalanceUsd === 'number';
  return (
    <form action={action} className="ai-credit">
      <label htmlFor={`cr-${provider}`}>Credit balance (USD)</label>
      <div className="ai-credit-row">
        <input id={`cr-${provider}`} name="balance" inputMode="decimal" placeholder="e.g. 25" defaultValue={set ? String(config.creditBalanceUsd) : ''} style={{ width: 110 }} />
        <button className="btn" disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
        <a href={url} target="_blank" rel="noreferrer" className="muted" style={{ fontSize: 12 }}>See balance at {provider === 'openai' ? 'OpenAI' : 'Anthropic'} ↗</a>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
        {set ? `Entered ${new Date(config.creditSetAt).toLocaleDateString('en-GB')}. ` : ''}
        Write what your account has left. playdesc counts down with an estimate of what it uses, shown on Home. Update it when you top up. Leave empty to stop tracking.
      </p>
      {state?.error && <p className="err-text" style={{ margin: 0, fontSize: 12 }}>{state.error}</p>}
      {state?.ok && <p className="muted" style={{ margin: 0, fontSize: 12 }}>{state.ok}</p>}
    </form>
  );
}

function CrmSyncFrequency({ slug, label, value }: { slug: string; label: string; value: 'daily' | 'weekly' | 'manual' }) {
  const [v, setV] = useState(value);
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const opts: { value: 'daily' | 'weekly' | 'manual'; label: string; hint: string }[] = [
    { value: 'daily', label: 'Once a day', hint: `All companies and contacts are synced from ${label} once every 24 hours.` },
    { value: 'weekly', label: 'Once a week', hint: `All companies and contacts are synced from ${label} once every 7 days.` },
    { value: 'manual', label: 'Only on request', hint: `Nothing syncs automatically. Click Sync now here for everything, or “↻ Sync from ${label}” on a company page for just that company.` },
  ];
  return (
    <div className="crm-del">
      <div className="crm-freq">
        <b>Sync from {label}</b>
        <div className="dir-seg" role="radiogroup" aria-label="How often to sync">
          {opts.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={v === o.value} aria-current={v === o.value ? 'true' : undefined} disabled={busy}
              onClick={() => {
                if (o.value === v) return;
                const prev = v; setV(o.value); setMsg(null);
                start(async () => { const r = await setCrmSyncFrequency(slug, o.value); if (r && 'error' in r && r.error) { setV(prev); setMsg({ text: r.error, err: true }); } else setMsg({ text: 'Saved.' }); });
              }}>{o.label}</button>
          ))}
        </div>
        {msg && <span className={msg.err ? 'err-text' : 'muted'} style={{ fontSize: 12 }}>{msg.text}</span>}
      </div>
      <p className="muted">{opts.find((o) => o.value === v)!.hint}</p>
    </div>
  );
}

/** Ska bolag och kontakter som raderas i playdesc också raderas i CRM:et? */
function CrmDeleteToggle({ slug, label, on }: { slug: string; label: string; on: boolean }) {
  const [checked, setChecked] = useState(on);
  const [busy, start] = useTransition();
  const [err, setErr] = useState('');
  return (
    <div className="crm-del">
      <label className="crm-del-row">
        <input type="checkbox" checked={checked} disabled={busy} onChange={(e) => {
          const next = e.target.checked;
          if (next && !confirm(`From now on, companies and contacts you delete in playdesc are also deleted in ${label}.\n\nThis affects your CRM directly. Turn it on?`)) return;
          setChecked(next); setErr('');
          start(async () => { const r = await setCrmDeleteSync(slug, next); if (r && 'error' in r && r.error) { setErr(r.error); setChecked(!next); } });
        }} />
        <span><b>Also delete in {label}</b> when companies or contacts are deleted in playdesc</span>
      </label>
      <p className="muted">
        Whatever you delete in playdesc is never synced back from {label}, whether this is on or not. With this on, deleted companies are also deleted in {label} (their people there are kept), and deleted contacts are deleted there too.
        {label === 'HubSpot' ? ' HubSpot keeps deleted records in its recycle bin for 90 days.' : ' In Attio a deleted record cannot be restored.'}
      </p>
      {err && <div className="notice err">{err}</div>}
    </div>
  );
}

export function Integrations({ slug, rows }: { slug: string; rows: IntegrationView[] }) {
  const get = (p: Provider) => rows.find((r) => r.provider === p);
  const crm = rows.find((r) => r.provider === 'hubspot' || r.provider === 'attio');
  const aiRows = rows.filter((r) => r.provider === 'openai' || r.provider === 'anthropic');
  const ai = [...aiRows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  const blockedCrm = (p: Provider) => (crm && crm.provider !== p ? `Disconnect ${INFO[crm.provider].label} first – one CRM at a time.` : undefined);
  return (
    <>
      <div className="card">
        <h2>CRM</h2>
        <p className="muted" style={{ margin: 0 }}>Companies, contacts and owners sync automatically as often as you choose below, and whenever you click Sync now. Signals are matched to CRM companies by domain.</p>
        <div className="intg-grid">
          <Card slug={slug} provider="hubspot" row={get('hubspot')} blocked={blockedCrm('hubspot')} />
          <Card slug={slug} provider="attio" row={get('attio')} blocked={blockedCrm('attio')} />
        </div>
        {crm && <CrmSyncFrequency slug={slug} label={INFO[crm.provider].label} value={crm.config?.syncFrequency === 'weekly' || crm.config?.syncFrequency === 'manual' ? crm.config.syncFrequency : 'daily'} />}
        {crm && <CrmDeleteToggle slug={slug} label={INFO[crm.provider].label} on={crm.config?.deleteInCrm === true} />}
      </div>
      <div className="card" id="ai">
        <h2>AI</h2>
        <p className="muted" style={{ margin: 0 }}>
          Used to turn pasted research into signals and to write email drafts in Opportunity Desk.
          {ai ? <> Active now: <b>{INFO[ai.provider].label}</b>{aiRows.length > 1 && ' (the most recently connected)'}.</> : ' No AI is connected yet.'}
        </p>
        <div className="intg-grid">
          <Card slug={slug} provider="openai" row={get('openai')} />
          <Card slug={slug} provider="anthropic" row={get('anthropic')} />
        </div>
      </div>
      <div className="card" id="linkupapi">
        <h2>LinkedIn data</h2>
        <p className="muted" style={{ margin: 0 }}>
          Find decision makers at a company and enrich company facts from LinkedIn – from the signal drawer and the company page.
        </p>
        <div className="intg-grid">
          <Card slug={slug} provider="linkupapi" row={get('linkupapi')} />
        </div>
      </div>
      <div className="card" id="slack">
        <h2>Slack</h2>
        <p className="muted" style={{ margin: 0 }}>
          Get new signals in a Slack channel as they arrive – or send a single signal from the desk with “Send to Slack”.
        </p>
        <div className="intg-grid">
          <Card slug={slug} provider="slack" row={get('slack')} />
        </div>
      </div>
      <div className="card" id="clay">
        <h2>Email &amp; LinkedIn enrichment</h2>
        <p className="muted" style={{ margin: 0 }}>
          Missing an email or a LinkedIn profile? People get one Clay button for each – in the desk, on the company page and in Contacts. What Clay finds is filled in automatically.
        </p>
        <div className="intg-grid">
          <Card slug={slug} provider="clay" row={get('clay')} />
        </div>
      </div>
    </>
  );
}

function SlackLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 122.8 122.8" aria-hidden="true">
      <path fill="#e01e5a" d="M25.8 77.6a12.9 12.9 0 1 1-12.9-12.9h12.9zm6.5 0a12.9 12.9 0 0 1 25.8 0v32.3a12.9 12.9 0 1 1-25.8 0z" />
      <path fill="#36c5f0" d="M45.2 25.8a12.9 12.9 0 1 1 12.9-12.9v12.9zm0 6.5a12.9 12.9 0 0 1 0 25.8H12.9a12.9 12.9 0 0 1 0-25.8z" />
      <path fill="#2eb67d" d="M97 45.2a12.9 12.9 0 1 1 12.9 12.9H97zm-6.5 0a12.9 12.9 0 0 1-25.8 0V12.9a12.9 12.9 0 1 1 25.8 0z" />
      <path fill="#ecb22e" d="M77.6 97a12.9 12.9 0 1 1-12.9 12.9V97zm0-6.5a12.9 12.9 0 0 1 0-25.8h32.3a12.9 12.9 0 0 1 0 25.8z" />
    </svg>
  );
}
