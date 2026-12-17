import { NextResponse } from 'next/server';
import { syncFromCrm, syncIsDue } from '@/lib/crm';
import { createAdminClient } from '@/lib/supabase/admin';
import { runCron } from '@/lib/cron-runs';
import { track, trackError, trackWarning } from '@/lib/tenant-jobs';

export const maxDuration = 300;

/** CRM sync. Runs every hour and syncs each customer when its chosen frequency (daily / weekly / manual) says it is due. Called by Vercel Cron with Authorization: Bearer CRON_SECRET. */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const res = await runCron('crm-sync', async () => {
    const db = createAdminClient();
    const { data, error } = await db.from('tenant_integrations').select('tenant_id, provider, config, last_sync_at').eq('kind', 'crm');
    if (error) throw new Error(error.message);
    const results: Record<string, unknown>[] = [];
    const started = Date.now();
    for (const row of data ?? []) {
      if (!syncIsDue(row.config, row.last_sync_at)) continue;
      if (Date.now() - started > 250_000) { results.push({ tenant: row.tenant_id, skipped: 'time limit' }); trackWarning(row.tenant_id, 'CRM sync skipped (time limit) – tries again next hour.'); continue; }
      await db.from('tenant_integrations').update({ config: { ...(row.config ?? {}), lastAttemptAt: new Date().toISOString() } })
        .eq('tenant_id', row.tenant_id).eq('provider', row.provider);
      try {
        const stats = await syncFromCrm(row.tenant_id);
        results.push({ tenant: row.tenant_id, ...stats });
        track(row.tenant_id, 'crm_companies', stats.companies); track(row.tenant_id, 'crm_contacts', stats.contacts); track(row.tenant_id, 'crm_syncs');
      } catch (e: any) {
        results.push({ tenant: row.tenant_id, error: String(e?.message ?? e).slice(0, 200) });
        trackError(row.tenant_id, `CRM sync (${row.provider}) failed: ${String(e?.message ?? e)}`);
      }
    }
    return { results };
  });
  return NextResponse.json(res);
}
