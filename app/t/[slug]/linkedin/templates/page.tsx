import Link from 'next/link';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { LinkedInSidebar } from '../../../../components/LinkedInSidebar';
import { deleteTemplate, saveTemplate } from '../actions';
import { LI_CSS } from '../shared';

export const dynamic = 'force-dynamic';

const VARS = ['{first_name}', '{last_name}', '{full_name}', '{title}', '{company}'];

function TemplateForm({ slug, t }: { slug: string; t?: { id: string; name: string; note: string | null; message: string } }) {
  return (
    <form action={saveTemplate.bind(null, slug, t?.id ?? null)} className="tpl-form">
      <label>Name<input name="name" required defaultValue={t?.name ?? ''} placeholder="e.g. Intro – CFOs in fintech" maxLength={120} /></label>
      <label>Message
        <textarea name="message" required rows={7} defaultValue={t?.message ?? ''} placeholder={'Hi {first_name},\n\nI saw that {company} …'} />
      </label>
      <label>Connection note <span className="muted" style={{ fontWeight: 400 }}>(optional, max 300 characters – sent with the connection request when the person is not yet a connection)</span>
        <textarea name="note" rows={2} maxLength={300} defaultValue={t?.note ?? ''} placeholder="Hi {first_name}, would be great to connect." />
      </label>
      <div className="acts"><button className="btn-primary">{t ? 'Save changes' : 'Create template'}</button></div>
    </form>
  );
}

export default async function LinkedInTemplates({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(slug);
  const db = createAdminClient();
  const [{ data: templates }, { data: usage }] = await Promise.all([
    db.from('linkedin_templates').select('id, name, note, message, created_by, updated_at').eq('tenant_id', ctx.tenant.id).order('updated_at', { ascending: false }),
    db.from('linkedin_outreach').select('template_id, status').eq('tenant_id', ctx.tenant.id).not('template_id', 'is', null).limit(10000),
  ]);
  const used = new Map<string, { queued: number; done: number }>();
  for (const u of usage ?? []) {
    const m = used.get(u.template_id) ?? { queued: 0, done: 0 };
    if (u.status === 'queued') m.queued++; else if (u.status !== 'cancelled') m.done++;
    used.set(u.template_id, m);
  }
  const base = `/t/${slug}`;

  return (
    <div className="app">
      <LinkedInSidebar email={ctx.email} tenant={ctx.tenant} memberships={ctx.memberships} isPlatformAdmin={ctx.isPlatformAdmin} canManage={ctx.canManage} active="templates" />
      <div className="main">
        <div className="topbar"><div className="crumb li-top"><span className="li-logo">in</span>LinkedIn · Message templates</div></div>
        <div className="page"><div className="page-inner">
          {sp.ok && <div className="notice">{sp.ok}</div>}
          {sp.err && <div className="notice err">{sp.err}</div>}
          <div className="card">
            <h2>Message templates</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Write a message once and activate it for many people under <Link href={`${base}/linkedin/contacts`}>Contacts in playdesc</Link>. Each person gets a personal copy with these filled in:{' '}
              {VARS.map((v) => <code key={v} style={{ marginRight: 6 }}>{v}</code>)}.
              Messages go into the <Link href={`${base}/linkedin/outreach`}>queue</Link> and are sent one at a time with a random pause in between, within your daily limit and sending hours.
              If the person is not a connection yet, a connection request is sent first and the message goes out the day after they accept.
            </p>
          </div>

          {(templates ?? []).map((t) => {
            const u = used.get(t.id);
            return (
              <details key={t.id} className="card tpl-card">
                <summary>
                  <b>{t.name}</b>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {u ? `${u.queued} in queue · ${u.done} sent` : 'Not used yet'} · updated {new Date(t.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}{t.created_by ? ` · by ${t.created_by}` : ''}
                  </span>
                  <span className="tpl-preview">{t.message.slice(0, 160)}{t.message.length > 160 ? '…' : ''}</span>
                </summary>
                <TemplateForm slug={slug} t={t} />
                <form action={deleteTemplate.bind(null, slug, t.id)} className="acts"><button className="btn" style={{ fontSize: 12 }}>Delete template</button></form>
              </details>
            );
          })}

          <div className="card">
            <h2>{templates?.length ? 'New template' : 'Create your first template'}</h2>
            <TemplateForm slug={slug} />
          </div>
          <style>{LI_CSS + `
.tpl-form { display: grid; gap: 10px; }
.tpl-form label { display: grid; gap: 4px; font-weight: 600; font-size: 13px; }
.tpl-form textarea, .tpl-form input { font: inherit; font-weight: 400; }
.tpl-card summary { cursor: pointer; display: grid; gap: 2px; list-style: none; }
.tpl-card summary::-webkit-details-marker { display: none; }
.tpl-preview { font-size: 13px; color: var(--muted); white-space: pre-wrap; }
.tpl-card[open] .tpl-preview { display: none; }
`}</style>
        </div></div>
      </div>
    </div>
  );
}
