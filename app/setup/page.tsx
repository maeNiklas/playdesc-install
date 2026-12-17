import Link from 'next/link';
import { isConfigured } from '@/lib/env';
import { setupReport, type Check } from '@/lib/setup';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Setup – playdesc' };

const CSS = `.setup{max-width:760px;margin:0 auto;padding:40px 20px 80px}
.setup h1{font-size:26px;margin:0 0 4px}
.setup h2{font-size:15px;margin:28px 0 10px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.setup .step{border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:8px 0;background:var(--bg)}
.setup .row{display:flex;gap:10px;align-items:flex-start}
.setup .dot{flex:0 0 22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;color:#fff}
.setup .ok{background:#16a34a}.setup .missing{background:#dc2626}.setup .warn{background:#d97706}.setup .optional{background:#94a3b8}
.setup .t{font-weight:600}
.setup .d{color:var(--muted);font-size:14px;margin-top:2px}
.setup ol{margin:8px 0 0;padding-left:20px;font-size:14px}
.setup code{background:var(--panel);padding:1px 5px;border-radius:5px;font-size:13px;word-break:break-all}
.setup .done{border:1px solid #16a34a;background:#f0fdf4;border-radius:10px;padding:14px 16px;margin-top:16px}
.setup .todo{border:1px solid #dc2626;background:#fef2f2;border-radius:10px;padding:14px 16px;margin-top:16px}`;

const MARK: Record<Check['state'], string> = { ok: '✓', missing: '!', warn: '!', optional: '–' };

function Step({ c }: { c: Check }) {
  return (
    <div className="step">
      <div className="row">
        <span className={`dot ${c.state}`} aria-label={c.state}>{MARK[c.state]}</span>
        <div>
          <div className="t">{c.title}</div>
          <div className="d">{c.detail}</div>
          {c.help && c.state !== 'ok' && <ol>{c.help.map((h) => <li key={h}><Linkify text={h} /></li>)}</ol>}
        </div>
      </div>
    </div>
  );
}

/** Gör adresser i hjälptexten kopierbara/klickbara. */
function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/\S+)/g);
  return <>{parts.map((p, i) => (/^https?:\/\//.test(p) ? <code key={i}>{p}</code> : <span key={i}>{p}</span>))}</>;
}

/** Bara plattformsadmins ser detaljerna när installationen är klar; innan dess är sidan öppen så att första användaren kan följa den. */
async function viewerIsAdmin() {
  if (!isConfigured) return false;
  try {
    const { data: { user } } = await (await createClient()).auth.getUser();
    if (!user?.email) return false;
    const { data } = await createAdminClient().from('platform_admins').select('email').eq('email', user.email.toLowerCase()).maybeSingle();
    return Boolean(data);
  } catch {
    return false;
  }
}

export default async function SetupPage() {
  const report = await setupReport();
  if (report.complete && !(await viewerIsAdmin())) {
    return (
      <main className="setup">
        <style>{CSS}</style>
        <h1>playdesc is installed</h1>
        <div className="done">Everything required is in place. <Link href="/login">Sign in</Link> to continue.</div>
      </main>
    );
  }
  const missing = report.required.filter((c) => c.state !== 'ok').length;
  return (
    <main className="setup">
      <style>{CSS}</style>
      <h1>Set up playdesc</h1>
      <p className="muted" style={{ margin: 0 }}>
        This page checks your installation. It never shows passwords or keys – only whether they are set.
        Change settings in Vercel (Project → Settings → Environment Variables), then redeploy and reload this page.
      </p>

      {report.complete ? (
        <div className="done">
          <b>The required setup is complete.</b>{' '}
          {report.tenantSlug ? <Link href={`/t/${report.tenantSlug}/home`}>Open your workspace</Link> : <Link href="/login">Sign in</Link>}
          {' '}– and go through the recommended steps below.
        </div>
      ) : (
        <div className="todo"><b>{missing} required step{missing === 1 ? '' : 's'} left.</b> Follow them in order from the top.</div>
      )}

      <h2>1. Required</h2>
      {report.required.map((c) => <Step key={c.id} c={c} />)}

      {report.recommended.length > 0 && <h2>2. Recommended</h2>}
      {report.recommended.map((c) => <Step key={c.id} c={c} />)}

      <h2>3. Optional</h2>
      {report.optional.map((c) => <Step key={c.id} c={c} />)}

      <p className="muted" style={{ marginTop: 28, fontSize: 13 }}>
        Integrations such as HubSpot, Attio, Clay, LinkupAPI, OpenAI and Slack are connected inside the app under Settings → Integrations once you are signed in.
      </p>
    </main>
  );
}
