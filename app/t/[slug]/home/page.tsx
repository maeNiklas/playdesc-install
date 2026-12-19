import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { getIntegrationWithSecret, listIntegrations, PROVIDERS } from '@/lib/integrations';
import { creditStatus, openAiBalance, type CreditStatus } from '@/lib/ai-usage';
import { clayCredits } from '@/lib/clay';
import { linkupClient } from '@/lib/linkup';
import { listMailboxes } from '@/lib/mailbox';
import { createAdminClient } from '@/lib/supabase/admin';
import { outreachStats } from '@/lib/replies';
import { Sidebar } from '../../../components/Sidebar';

export const dynamic = 'force-dynamic';

/** "anna.svensson@…" → "Anna" */
function firstName(email: string) {
  const part = email.split('@')[0].split(/[._-]/)[0] ?? '';
  return part ? part.charAt(0).toUpperCase() + part.slice(1) : '';
}

export default async function HomePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ period?: string }> }) {
  const { slug } = await params;
  const { period: per } = await searchParams;
  const period = per === '7' ? 7 : per === '90' ? 90 : 30;
  const ctx = await getTenantContext(slug);
  const base = `/t/${slug}`;
  const t = ctx.tenant.id;
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const count = (q: any) => q.then((r: { count: number | null }) => r.count ?? 0);
  // Åtkomsten är redan kontrollerad – räkningarna går med servernyckeln (ingen behörighetsregel per rad).
  const db = createAdminClient();
  const [integrations, mailboxes, newSignals, signals7d, companies, contacts, scheduled, funnel] = await Promise.all([
    listIntegrations(t), listMailboxes(ctx.email),
    count(db.from('events').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('status', 'new')),
    count(db.from('events').select('id', { count: 'exact', head: true }).eq('tenant_id', t).gte('occurred_at', since)),
    count(db.from('companies').select('id', { count: 'exact', head: true }).eq('tenant_id', t)),
    count(db.from('contacts').select('id', { count: 'exact', head: true }).eq('tenant_id', t)),
    count(db.from('scheduled_emails').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('status', 'scheduled')),
    outreachStats(t, period),
  ]);
  const has = (p: string) => integrations.some((i) => i.provider === p);
  // Alla anslutna AI-tjänster visas; den som används (senast uppdaterad) står först.
  const aiLabels = integrations.filter((i) => i.kind === 'ai')
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((i) => (i.provider === 'openai' ? 'ChatGPT' : 'Claude'));
  const ai = aiLabels.length ? { label: aiLabels.join(' · ') } : process.env.ANTHROPIC_API_KEY ? { label: 'Claude' } : null;
  const crm = integrations.find((i) => i.kind === 'crm');
  const settings = ctx.canManage ? `${base}/settings` : null;
  const connections = [
    { label: 'AI', ok: Boolean(ai), detail: ai ? ai.label : 'Not connected', href: settings },
    { label: 'LinkedIn', ok: has('linkupapi'), detail: has('linkupapi') ? (integrations.find((i) => i.provider === 'linkupapi')?.config?.profile?.name ?? 'LinkupAPI') : 'Not connected', href: settings },
    { label: 'CRM', ok: Boolean(crm), detail: crm ? PROVIDERS[crm.provider].label : 'Not connected', href: settings },
    { label: 'Clay', ok: has('clay'), detail: has('clay') ? 'Connected' : 'Not connected', href: settings },
    { label: 'My mailbox', ok: mailboxes.length > 0, detail: mailboxes[0]?.mailbox_address ?? 'Not connected', href: `${base}/mailbox` },
    { label: 'Slack', ok: has('slack'), detail: has('slack') ? 'Connected' : 'Not connected', href: settings },
  ];
  const ready = connections.filter((c) => c.ok).length;

  // Krediter: uppskattat AI-saldo (angivet i Settings minus appens förbrukning) och LinkupAPI:s saldo direkt från API:t.
  const aiRows = integrations.filter((i) => i.provider === 'openai' || i.provider === 'anthropic');
  const linkupRow = integrations.find((i) => i.provider === 'linkupapi');
  const clayRow = integrations.find((i) => i.provider === 'clay' && i.config?.mode === 'api');
  const timeout = <T,>(p: Promise<T>, ms = 4000) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
  const [aiCredits, linkupCredits, clayBal, openAiBal] = await Promise.all([
    Promise.all(aiRows.map((i) => creditStatus(t, i.provider as 'openai' | 'anthropic', i.config))),
    linkupRow ? (async () => {
      try {
        const intg = await getIntegrationWithSecret(t, { provider: 'linkupapi' });
        if (!intg) return null;
        return await Promise.race([linkupClient(intg.secret).credits(), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
      } catch { return null; }
    })() : Promise.resolve(null),
    clayRow ? (async () => {
      try {
        const intg = await getIntegrationWithSecret(t, { provider: 'clay' });
        if (!intg) return null;
        return (await timeout(clayCredits(intg.secret), 8000)) ?? { error: 'Clay did not answer in time.' };
      } catch (e: any) { return { error: String(e?.message ?? e).slice(0, 180) }; }
    })() : Promise.resolve(null),
    aiRows.some((i) => i.provider === 'openai') ? (async () => {
      const intg = await getIntegrationWithSecret(t, { provider: 'openai' });
      return intg ? openAiBalance(intg.secret) : null;
    })() : Promise.resolve(null),
  ]);
  const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-GB')}`;
  type Credit = { label: string; value: string; sub: string; pct: number | null; tone: 'ok' | 'warn' | 'err' | 'off' };
  const credits: Credit[] = aiCredits.map((c: CreditStatus): Credit => {
    const label = c.provider === 'openai' ? 'ChatGPT (OpenAI)' : 'Claude (Anthropic)';
    // 1) Leverantören har själv svarat att krediterna är slut.
    if (c.exhaustedAt) return {
      label, value: 'Out of credits', pct: 0, tone: 'err',
      sub: `${c.provider === 'openai' ? 'OpenAI' : 'Anthropic'} said so ${new Date(c.exhaustedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' })} – top up, then it clears by itself`,
    };
    // 2) Saldot gick att läsa direkt från OpenAI.
    if (c.provider === 'openai' && openAiBal) {
      const pct = openAiBal.granted ? openAiBal.available / openAiBal.granted : null;
      return { label, value: `${usd(openAiBal.available)} left`, pct, tone: openAiBal.available < 1 ? 'err' : pct != null && pct < 0.25 ? 'warn' : 'ok', sub: 'From OpenAI' };
    }
    if (c.remaining == null) return { label, value: 'Balance not set', sub: `${usd(c.last30d)} used last 30 days`, pct: null, tone: 'off' };
    const pct = c.balance ? c.remaining / c.balance : 0;
    const tone = c.remaining <= 0.5 || pct < 0.1 ? 'err' : pct < 0.25 ? 'warn' : 'ok';
    return {
      label, value: `≈ ${usd(c.remaining)} left`, pct, tone,
      sub: `of ${usd(c.balance!)} entered ${new Date(c.balanceSetAt!).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}${c.daysLeft != null ? ` · lasts ≈ ${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} at current pace` : ''}`,
    };
  });
  if (clayRow) {
    credits.push(clayBal && 'balance' in clayBal
      ? {
        label: 'Clay', value: `${Math.round(clayBal.balance).toLocaleString('en-GB')} credits left`, pct: null,
        tone: clayBal.balance <= 0 ? 'err' : clayBal.balance < 100 ? 'warn' : 'ok',
        sub: [clayBal.actions != null ? `${Math.round(clayBal.actions).toLocaleString('en-GB')} actions left` : null,
          clayBal.userLimit != null && clayBal.userLeft != null ? `your limit: ${Math.round(clayBal.userLeft).toLocaleString('en-GB')} of ${Math.round(clayBal.userLimit).toLocaleString('en-GB')} this month` : null,
          'From Clay'].filter(Boolean).join(' · '),
      }
      : { label: 'Clay', value: 'Could not read', sub: clayBal && 'error' in clayBal ? clayBal.error : 'No answer from Clay', pct: null, tone: 'off' });
  }
  if (linkupRow) {
    credits.push(linkupCredits
      ? linkupCredits.unlimited
        ? { label: 'LinkupAPI', value: 'Unlimited', sub: 'Account plan – LinkedIn calls use no credits', pct: null, tone: 'ok' }
        : { label: 'LinkupAPI', value: `${(linkupCredits.credits ?? 0).toLocaleString('en-GB')} credits left`, sub: 'From LinkupAPI', pct: null, tone: (linkupCredits.credits ?? 0) < 50 ? 'warn' : 'ok' }
      : { label: 'LinkupAPI', value: 'Could not read', sub: 'See app.linkupapi.com', pct: null, tone: 'off' });
  }

  const cards = [
    { href: `${base}?view=hot`, icon: '🔥', color: '#f97316', title: 'Which companies are hot?', text: 'Companies with the most and strongest signals right now.' },
    { href: `${base}/incoming`, icon: '📥', color: '#2563eb', title: 'What signals came in?', text: newSignals ? `${newSignals} new signal${newSignals === 1 ? '' : 's'} waiting to be reviewed.` : 'Every signal that has arrived, and from where.' },
    { href: `${base}/source`, icon: '🔎', color: '#0f766e', title: 'Who should I reach out to next?', text: 'Find new people at companies that match your customers.' },
    { href: `${base}/contacts`, icon: '👥', color: '#7c3aed', title: 'Who is in our database?', text: 'Contacts and companies, with email, phone and LinkedIn.' },
  ];
  const stats = [
    { label: 'New signals', value: newSignals, href: `${base}/incoming` },
    { label: 'Signals last 7 days', value: signals7d, href: `${base}/signal-log` },
    { label: 'Companies', value: companies, href: `${base}/companies` },
    { label: 'Contacts', value: contacts, href: `${base}/contacts` },
    { label: 'Scheduled emails', value: scheduled, href: base },
  ];
  const name = firstName(ctx.email);

  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="home" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#111827' }}>H</span>Home</div></div>
        <div className="page"><div className="page-inner home">
          <h1 className="home-hi">Hi{name ? ` ${name}` : ''} <span aria-hidden="true">👋</span> <span className="muted">What do you want to do?</span></h1>

          <Link href={base} className="home-hero">
            <span className="home-hero-ico" aria-hidden="true">★</span>
            <span className="home-hero-text">
              <strong>Who should I work on today?</strong>
              <span>The companies and people most worth contacting right now – why, and a suggested message to each.</span>
            </span>
            <span className="home-hero-btn">Start →</span>
          </Link>


          <div className="home-cards">
            {cards.map((c) => (
              <Link key={c.href} href={c.href} className="home-card">
                <span className="home-card-ico" style={{ background: c.color }} aria-hidden="true">{c.icon}</span>
                <span><strong>{c.title}</strong><span className="muted">{c.text}</span></span>
              </Link>
            ))}
          </div>

          <div className="home-sec">
            <h2>Results</h2>
            <span className="home-per">{[7, 30, 90].map((d) => <Link key={d} href={`${base}/home${d === 30 ? '' : `?period=${d}`}`} className={period === d ? 'on' : ''}>{d} days</Link>)}</span>
          </div>
          <div className="home-funnel">
            <Link href={`${base}/signal-log`} className="home-fstep">
              <span className="home-fico" style={{ background: '#2563eb' }}>⚡</span>
              <b>{funnel.signals.toLocaleString('en-GB')}</b><span>Signals in</span>
              <small className="muted">received last {period} days</small>
            </Link>
            <span className="home-farrow" aria-hidden="true">→</span>
            <Link href={`${base}/queue`} className="home-fstep">
              <span className="home-fico" style={{ background: '#db2777' }}>➤</span>
              <b>{funnel.activated.toLocaleString('en-GB')}</b><span>People activated</span>
              <small className="muted">✉ {funnel.activatedEmail} emailed · in {funnel.activatedLinkedIn} on LinkedIn</small>
            </Link>
            <span className="home-farrow" aria-hidden="true">→</span>
            <Link href={`${base}/linkedin/inbox`} className="home-fstep">
              <span className="home-fico" style={{ background: '#16a34a' }}>↩</span>
              <b>{funnel.replied.toLocaleString('en-GB')}{funnel.activated > 0 && <em> {Math.round((funnel.replied / funnel.activated) * 100)}%</em>}</b><span>Replied</span>
              <small className="muted">✉ {funnel.repliedEmail} by email · in {funnel.repliedLinkedIn} on LinkedIn</small>
            </Link>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>Activated = an email sent or a LinkedIn request/message sent from playdesc. Replies are picked up automatically from your LinkedIn inbox and your connected mailboxes (checked every 30 min – 3 h).</p>

          <div className="home-sec">
            <h2>Your workspace</h2>
            <span className="muted" style={{ fontSize: 12 }}>{ctx.tenant.name}</span>
          </div>
          <div className="home-panel">
            <div className="home-status">
              <div className="home-ring" style={{ ['--p' as any]: `${(ready / connections.length) * 100}%` }}>
                <span><b>{ready}/{connections.length}</b><small>connected</small></span>
              </div>
              <div>
                <div style={{ fontWeight: 600 }}>{ctx.email}</div>
                <div className="home-stats">
                  {stats.map((s) => (
                    <Link key={s.label} href={s.href} className="home-stat"><b>{s.value.toLocaleString('en-GB')}</b><span className="muted">{s.label}</span></Link>
                  ))}
                </div>
              </div>
            </div>
            <div className="home-conn">
              <div className="home-conn-head"><span>Connections</span>{settings && <Link href={settings}>Settings</Link>}</div>
              {connections.map((c) => (
                <div key={c.label} className="home-conn-row">
                  <span className="home-dot" style={{ background: c.ok ? 'var(--ok)' : 'var(--off)' }} aria-hidden="true" />
                  <span style={{ fontWeight: 500 }}>{c.label}</span>
                  {c.href && !c.ok
                    ? <Link href={c.href} className="home-conn-detail">Connect</Link>
                    : <span className="home-conn-detail muted" title={c.detail}>{c.detail}</span>}
                </div>
              ))}
            </div>
          </div>

          {credits.length > 0 && <>
            <div className="home-sec">
              <h2>Credits</h2>
              {settings && <Link href={`${settings}#ai`} style={{ fontSize: 12 }}>Update balance</Link>}
            </div>
            <div className="home-credits">
              {credits.map((c) => (
                <div key={c.label} className="home-credit">
                  <div className="home-credit-top"><span className="muted">{c.label}</span><span className={`home-credit-dot ${c.tone}`} aria-hidden="true" /></div>
                  <b className={c.tone === 'off' ? 'muted' : ''}>{c.value}</b>
                  {c.pct != null && <div className="home-bar"><span className={c.tone} style={{ width: `${Math.max(2, Math.min(100, c.pct * 100))}%` }} /></div>}
                  <span className="muted" style={{ fontSize: 12 }}>{c.sub}</span>
                </div>
              ))}
            </div>
            {aiCredits.length > 0 && <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>Clay and LinkupAPI come straight from each service. Anthropic (and usually OpenAI) don’t share the balance with apps, so playdesc shows “Out of credits” as soon as they say so, and otherwise an estimate from the balance you enter in Settings minus playdesc’s own usage.</p>}
          </>}

          <p className="muted" style={{ fontSize: 13, marginTop: 18 }}>
            Built from your <Link href={`${base}/context`}>Context</Link>, <Link href={`${base}/incoming`}>incoming signals</Link> and
            your <Link href={`${base}/companies`}>companies</Link>. Connect LinkedIn, CRM and the AI under {settings ? <Link href={settings}>Settings</Link> : 'Settings'}.
          </p>
        </div></div>
      </div>
      <style>{`
.page-inner.home { max-width: 880px; display: block; }
.home-hi { font-size: 22px; font-weight: 600; margin: 4px 0 16px; }
.home-hi .muted { font-size: 15px; font-weight: 400; margin-left: 4px; }
.home-hero { display: flex; align-items: center; gap: 16px; padding: 18px 20px; border-radius: 12px; color: #fff; text-decoration: none;
  background: linear-gradient(100deg, #0b1220 0%, #0c2a4d 45%, #0369a1 100%); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.home-hero:hover { filter: brightness(1.08); }
.home-hero-ico { width: 40px; height: 40px; flex: none; border-radius: 9px; display: grid; place-items: center; font-size: 20px; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.18); }
.home-hero-text { display: grid; gap: 3px; flex: 1; min-width: 0; }
.home-hero-text strong { font-size: 17px; }
.home-hero-text span { font-size: 13px; color: rgba(255,255,255,.78); }
.home-hero-btn { flex: none; background: #fff; color: #0b1220; font-weight: 600; padding: 8px 16px; border-radius: 999px; font-size: 14px; }
.home-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 10px; }
.home-card { display: flex; gap: 10px; align-items: flex-start; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); color: var(--ink); text-decoration: none; }
.home-card:hover { background: var(--hover); }
.home-card strong { display: block; font-size: 14px; margin-bottom: 3px; }
.home-card .muted { font-size: 12.5px; line-height: 1.4; }
.home-card-ico { width: 30px; height: 30px; flex: none; border-radius: 8px; display: grid; place-items: center; font-size: 15px; }
.home-sec { display: flex; align-items: baseline; justify-content: space-between; margin: 26px 0 8px; }
.home-sec h2 { font-size: 16px; margin: 0; }
.home-panel { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 16px; padding: 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); }
.home-status { display: flex; gap: 16px; align-items: center; min-width: 0; }
.home-ring { --p: 0%; width: 76px; height: 76px; flex: none; border-radius: 50%; display: grid; place-items: center;
  background: conic-gradient(var(--ok) var(--p), var(--line) 0); }
.home-ring > span { width: 62px; height: 62px; border-radius: 50%; background: var(--bg); display: grid; place-content: center; text-align: center; }
.home-ring b { font-size: 18px; line-height: 1; } .home-ring small { font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
.home-stats { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 8px; }
.home-stat { display: grid; color: var(--ink); text-decoration: none; }
.home-stat b { font-size: 17px; } .home-stat .muted { font-size: 12px; }
.home-stat:hover .muted { color: var(--accent); }
.home-conn { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; background: var(--panel); display: grid; gap: 7px; align-content: start; font-size: 13px; }
.home-conn-head { display: flex; justify-content: space-between; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
.home-conn-head a { text-transform: none; letter-spacing: 0; font-weight: 500; }
.home-conn-row { display: grid; grid-template-columns: 8px auto 1fr; align-items: center; gap: 8px; }
.home-conn-detail { text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.home-dot { width: 8px; height: 8px; border-radius: 50%; }
.home-per { display: inline-flex; gap: 2px; border: 1px solid var(--line); border-radius: 999px; padding: 2px; }
.home-per a { font-size: 12px; padding: 3px 10px; border-radius: 999px; color: var(--muted); text-decoration: none; }
.home-per a.on { background: var(--ink); color: var(--bg); }
.home-funnel { display: grid; grid-template-columns: 1fr auto 1fr auto 1fr; gap: 8px; align-items: stretch; }
.home-fstep { display: grid; gap: 2px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); color: var(--ink); text-decoration: none; }
.home-fstep:hover { background: var(--hover); }
.home-fstep b { font-size: 26px; line-height: 1.1; }
.home-fstep b em { font-style: normal; font-size: 14px; color: #16a34a; margin-left: 4px; }
.home-fstep > span:not(.home-fico) { font-weight: 600; font-size: 13.5px; }
.home-fstep small { font-size: 12px; }
.home-fico { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; color: #fff; font-size: 14px; margin-bottom: 6px; }
.home-farrow { align-self: center; color: var(--muted); font-size: 18px; }
@media (max-width: 760px) { .home-funnel { grid-template-columns: 1fr; } .home-farrow { display: none; } }
.home-credits { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
.home-credit { display: grid; gap: 5px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); font-size: 13px; }
.home-credit b { font-size: 17px; }
.home-credit-top { display: flex; justify-content: space-between; align-items: center; font-size: 12px; }
.home-credit-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--off); }
.home-credit-dot.ok, .home-bar .ok { background: var(--ok); }
.home-credit-dot.warn, .home-bar .warn { background: #f59e0b; }
.home-credit-dot.err, .home-bar .err { background: #dc2626; }
.home-bar { height: 6px; border-radius: 999px; background: var(--line); overflow: hidden; }
.home-bar > span { display: block; height: 100%; border-radius: 999px; }
@media (max-width: 1000px) { .home-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } .home-panel { grid-template-columns: 1fr; } }
@media (max-width: 560px) { .home-cards { grid-template-columns: 1fr; } .home-hero { flex-wrap: wrap; } }
`}</style>
    </div>
  );
}
