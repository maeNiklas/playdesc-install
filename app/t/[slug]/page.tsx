import { getSendingSettings } from '@/lib/sending-settings';
import { nextSendTime } from '@/lib/work-hours';
import { createAdminClient } from '@/lib/supabase/admin';
import { getTenantContext } from '@/lib/auth';
import { getEmailDefaults, getEmailInstructions } from '@/lib/email-settings';
import { listMailboxes } from '@/lib/mailbox';
import { listIntegrations, PROVIDERS } from '@/lib/integrations';
import { loadDeskData } from '@/lib/desk-data';
import { getSignalSensitivity } from '@/lib/icp';
import { Sidebar } from '../../components/Sidebar';
import { Desk } from './Desk';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function DeskPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ view?: string }> }) {
  const { slug } = await params;
  const { view: v } = await searchParams;
  const view = v === 'hot' || v === 'handled' ? v : 'active';
  const ctx = await getTenantContext(slug);
  // Åtkomsten är redan kontrollerad – servernyckeln slipper behörighetsregeln per rad. Allt hämtas samtidigt.
  const db = createAdminClient();
  const [{ companies, events }, sensitivity, integrations, emailDefaults, mailboxes, instructions, { data: scheduled }, sending] = await Promise.all([loadDeskData(db, ctx.tenant.id), getSignalSensitivity(ctx.tenant.id), listIntegrations(ctx.tenant.id), getEmailDefaults(ctx.tenant.id), listMailboxes(ctx.email), getEmailInstructions(ctx.tenant.id, { all: true }),
    db.from('scheduled_emails').select('id, contact_id, step, subject, send_at, user_email').eq('tenant_id', ctx.tenant.id).eq('status', 'scheduled').order('send_at').limit(500), getSendingSettings(ctx.tenant.id)]);
  const ai = integrations.some((i) => i.kind === 'ai') || Boolean(process.env.ANTHROPIC_API_KEY);
  const crm = integrations.find((i) => i.kind === 'crm');
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant}
        canManage={ctx.canManage} active={view === 'active' ? 'desk' : view} />
      <Desk slug={slug} view={view} me={ctx.email} crmLabel={crm ? PROVIDERS[crm.provider].label : null} aiEnabled={Boolean(ai)} linkedinEnabled={integrations.some((i) => i.provider === 'linkupapi')} clayEnabled={integrations.some((i) => i.provider === 'clay')} slackEnabled={integrations.some((i) => i.provider === 'slack')} emailDefaults={emailDefaults} mailboxes={mailboxes.map((m) => ({ id: m.id, address: m.mailbox_address, isDefault: m.is_default }))} instructions={instructions} scheduled={(scheduled ?? []).map((s) => ({ ...s, send_at: nextSendTime(new Date(s.send_at), sending.email).toISOString() })) as any} sensitivity={sensitivity} hours={sending.email}
        companies={companies} events={events} />
    </div>
  );
}
