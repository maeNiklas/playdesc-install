import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { appOrigin } from '@/lib/env';
import { sendMail } from '@/lib/mailbox';
import { isWorkingTime } from '@/lib/work-hours';
import { withTenantTracking, type TenantAcc } from '@/lib/tenant-jobs';

export type CronStatus = 'ok' | 'warning' | 'error';
// staleAfterHours: hur länge utan körning innan jobbet räknas som stillastående. workHoursOnly: räkna bara under arbetstid.
// needs: vilken integration jobbet kräver hos kunden (annars visas det som "not used").
/**
 * CRON_SCHEDULE=frequent när jobben körs tätt (Vercel Pro med vercel.pro.json, eller GitHub Actions).
 * Annars (standard, Vercels gratisplan) körs varje jobb en gång per dygn och hälsokontrollen väntar 26 timmar.
 */
const FREQUENT = process.env.CRON_SCHEDULE === 'frequent';
const every = (often: string) => (FREQUENT ? often : 'daily');
const stale = (hours: number) => (FREQUENT ? hours : 26);

export const CRON_JOBS: Record<string, { label: string; staleAfterHours: number; workHoursOnly?: boolean; needs?: { kind?: string; provider?: string } }> = {
  'send-scheduled': { label: `Sending (email, LinkedIn, ICP – ${every('every 15 min')})`, staleAfterHours: stale(1) },
  'crm-sync': { label: `CRM sync (checked ${every('hourly')})`, staleAfterHours: stale(3), needs: { kind: 'crm' } },
  slack: { label: `Slack (new signals – ${every('every 5 min')})`, staleAfterHours: stale(1), needs: { provider: 'slack' } },
  'signal-sourcing': { label: `Signal Sourcing (${every('hourly')})`, staleAfterHours: stale(3), needs: { provider: 'openai' } },
};
const ALERT_COOLDOWN_H = 6;

/** Letar upp fel i ett jobbresultat: {error} någonstans = error, misslyckade poster (failed > 0) = warning. */
export function classify(summary: unknown): { status: CronStatus; problems: string[] } {
  const problems: string[] = [];
  let status: CronStatus = 'ok';
  const walk = (v: unknown, path: string) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    const o = v as Record<string, unknown>;
    const where = `${path || 'jobb'}${typeof o.tenant === 'string' ? ` (kund ${o.tenant})` : ''}`;
    if (typeof o.error === 'string' && o.error) { status = 'error'; problems.push(`${where}: ${o.error}`); }
    if (typeof o.failed === 'number' && o.failed > 0) { if (status === 'ok') status = 'warning'; problems.push(`${where}: ${o.failed} misslyckades`); }
    for (const [k, x] of Object.entries(o)) if (k !== 'error') walk(x, path ? `${path}.${k}` : k);
  };
  walk(summary, '');
  return { status, problems };
}

/** Kör ett schemalagt jobb, loggar resultatet och larmar vid fel. */
export async function runCron<T>(job: string, fn: () => Promise<T>): Promise<{ status: CronStatus; summary: T | null; error?: string }> {
  const started = new Date();
  let summary: T | null = null;
  let status: CronStatus;
  let problems: string[];
  let error: string | undefined;
  let byTenant = new Map<string, TenantAcc>();
  try {
    ({ result: summary, byTenant } = await withTenantTracking(fn));
    ({ status, problems } = classify(summary));
  } catch (e: any) {
    error = String(e?.message ?? e).slice(0, 500);
    status = 'error';
    problems = [error];
  }
  const db = createAdminClient();
  const { data: row } = await db.from('cron_runs').insert({
    job, status, summary: summary as any, error: error ?? (problems.length ? problems.join('\n').slice(0, 2000) : null),
    started_at: started.toISOString(), duration_ms: Date.now() - started.getTime(),
  }).select('id').single();

  await logPerTenant(job, started, byTenant).catch((e) => console.error('[cron] tenant log failed', e));

  // Fel som hör till en kund larmas per kund (logPerTenant). Här larmar vi bara när själva jobbet kraschar.
  const tenantErrors = [...byTenant.values()].some((x) => x.errors.length);
  if (row && (error || (status === 'error' && !tenantErrors))) {
    try {
      const since = new Date(Date.now() - ALERT_COOLDOWN_H * 3600e3).toISOString();
      const { count } = await db.from('cron_runs').select('id', { count: 'exact', head: true })
        .eq('job', job).eq('status', status).eq('alerted', true).gte('started_at', since);
      if (!count) {
        await sendAlert(job, status, problems);
        await db.from('cron_runs').update({ alerted: true }).eq('id', row.id);
      }
    } catch (e) { console.error('[cron] alert failed', e); }
  }
  // Håll loggen kort: 30 dagar.
  if (Math.random() < 0.05) {
    const cutoff = new Date(Date.now() - 30 * 86400e3).toISOString();
    await db.from('cron_runs').delete().lt('started_at', cutoff);
    await db.from('tenant_job_runs').delete().lt('started_at', cutoff);
  }
  if (status !== 'ok') console.error(`[cron] ${job} ${status}`, problems);
  return { status, summary, error };
}

function tenantStatus(a: TenantAcc): CronStatus {
  if (a.errors.length) return 'error';
  if (a.warnings.length) return 'warning';
  return 'ok';
}

/** En rad per kund som jobbet gjorde något för (eller fick fel hos), plus larm per kund. */
async function logPerTenant(job: string, started: Date, byTenant: Map<string, TenantAcc>) {
  if (!byTenant.size) return;
  const db = createAdminClient();
  const rows = [...byTenant].map(([tenant_id, a]) => ({
    tenant_id, job, status: tenantStatus(a), summary: a.counts,
    error: [...a.errors, ...a.warnings].join('\n').slice(0, 2000) || null, started_at: started.toISOString(),
  }));
  const { data: inserted } = await db.from('tenant_job_runs').insert(rows).select('id, tenant_id, status');
  const bad = (inserted ?? []).filter((r) => r.status === 'error');
  if (!bad.length) return;
  const since = new Date(Date.now() - ALERT_COOLDOWN_H * 3600e3).toISOString();
  const { data: tenants } = await db.from('tenants').select('id, name, slug').in('id', bad.map((b) => b.tenant_id));
  for (const b of bad) {
    const { count } = await db.from('tenant_job_runs').select('id', { count: 'exact', head: true })
      .eq('tenant_id', b.tenant_id).eq('job', job).eq('alerted', true).gte('started_at', since);
    if (count) continue;
    const t = (tenants ?? []).find((x) => x.id === b.tenant_id);
    await sendAlert(job, 'error', byTenant.get(b.tenant_id)!.errors, t ? { name: t.name, slug: t.slug } : undefined);
    await db.from('tenant_job_runs').update({ alerted: true }).eq('id', b.id);
  }
}

/** Larm: Slack/Teams-webhook om ALERT_WEBHOOK_URL finns, annars/också mejl till plattformsadmins från deras egen anslutna inkorg. */
async function sendAlert(job: string, status: CronStatus, problems: string[], tenant?: { name: string; slug: string }) {
  const site = appOrigin();
  const label = CRON_JOBS[job]?.label ?? job;
  const title = `playdesc${tenant ? ` – ${tenant.name}` : ''}: ${status === 'error' ? 'fel' : 'varning'} i ${label}`;
  const link = tenant ? `${site}/t/${tenant.slug}/settings?tab=health` : `${site}/admin`;
  const body = `${title}\n\n${problems.slice(0, 15).join('\n')}\n\nSe ${link}\n\n(Nästa larm för samma jobb${tenant ? ' och kund' : ''} tidigast om ${ALERT_COOLDOWN_H} timmar.)`;
  const hook = process.env.ALERT_WEBHOOK_URL;
  if (hook) await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: body }) }).catch(() => {});
  const db = createAdminClient();
  const { data: admins } = await db.from('platform_admins').select('email');
  for (const a of admins ?? []) {
    try { await sendMail(a.email, { to: a.email, subject: title, body }); }
    catch { /* ingen ansluten inkorg – larmet syns ändå i Admin */ }
  }
}

export type TenantJobHealth = {
  job: string; label: string; used: boolean;
  schedulerLast: string | null; schedulerStale: boolean; schedulerCrashed: string | null;
  lastActivity: any | null; problems24h: number; lastProblem: any | null; status: CronStatus | 'not running' | 'idle';
};

/** Hälsa per jobb för en kund: schemaläggaren (gemensam) + det jobbet gjort och fått för fel hos just den här kunden. */
export async function tenantJobHealth(tenantId: string, integrations: { kind: string; provider: string }[]): Promise<TenantJobHealth[]> {
  const db = createAdminClient();
  const dayAgo = new Date(Date.now() - 86400e3).toISOString();
  return Promise.all(Object.entries(CRON_JOBS).map(async ([job, { label, staleAfterHours, workHoursOnly, needs }]) => {
    const used = !needs || integrations.some((i) => (needs.kind ? i.kind === needs.kind : true) && (needs.provider ? i.provider === needs.provider : true));
    const [{ data: sched }, { data: last }, { count }, { data: lastProblem }] = await Promise.all([
      db.from('cron_runs').select('started_at, error, summary').eq('job', job).order('started_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('tenant_job_runs').select('*').eq('tenant_id', tenantId).eq('job', job).order('started_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('tenant_job_runs').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('job', job).neq('status', 'ok').gte('started_at', dayAgo),
      db.from('tenant_job_runs').select('*').eq('tenant_id', tenantId).eq('job', job).neq('status', 'ok').gte('started_at', dayAgo).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    ]);
    const inWindow = !workHoursOnly || (isWorkingTime() && isWorkingTime(new Date(Date.now() - staleAfterHours * 3600e3)));
    const schedulerStale = used && inWindow && (!sched || Date.now() - new Date(sched.started_at).getTime() > staleAfterHours * 3600e3);
    // Kraschade hela jobbet (inget resultat alls) drabbar alla kunder.
    const schedulerCrashed = sched && sched.summary == null && sched.error ? String(sched.error) : null;
    const status: TenantJobHealth['status'] = !used ? 'idle'
      : schedulerStale ? 'not running'
      : schedulerCrashed ? 'error'
      : last && last.status !== 'ok' ? last.status
      : count ? 'warning' : 'ok';
    return { job, label, used, schedulerLast: sched?.started_at ?? null, schedulerStale, schedulerCrashed, lastActivity: last, problems24h: count ?? 0, lastProblem, status };
  }));
}

/** Senaste loggrader för en kund. */
export async function tenantJobLog(tenantId: string, limit = 60) {
  const { data } = await createAdminClient().from('tenant_job_runs').select('id, job, status, summary, error, started_at')
    .eq('tenant_id', tenantId).order('started_at', { ascending: false }).limit(limit);
  return data ?? [];
}

/** Admin: värsta status senaste 24 h per kund (för kundlistan). */
export async function tenantHealthOverview(): Promise<Map<string, { errors: number; warnings: number }>> {
  const dayAgo = new Date(Date.now() - 86400e3).toISOString();
  const { data } = await createAdminClient().from('tenant_job_runs').select('tenant_id, status').neq('status', 'ok').gte('started_at', dayAgo).limit(5000);
  const m = new Map<string, { errors: number; warnings: number }>();
  for (const r of data ?? []) {
    const x = m.get(r.tenant_id) ?? { errors: 0, warnings: 0 };
    if (r.status === 'error') x.errors++; else x.warnings++;
    m.set(r.tenant_id, x);
  }
  return m;
}
