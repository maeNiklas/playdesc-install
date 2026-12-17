import { after, NextResponse } from 'next/server';
import { autoEvaluateFit } from '@/lib/auto-fit';
import { z } from 'zod';
import { ingestEvent, tenantFromApiKey, type IngestResult } from '@/lib/ingest';
import { GenericEventSchema } from '@/lib/normalize';
import { createAdminClient } from '@/lib/supabase/admin';
import { guessNames, logSignals } from '@/lib/signal-log';
import { CHANNEL_OFF, getIntake, readAbout, readDetails } from '@/lib/intake';

export const maxDuration = 300;

/** POST /api/events – generiskt intag. Header x-api-key: kundens API-nyckel. */
export async function POST(req: Request) {
  const tenantId = await tenantFromApiKey(req);
  if (!tenantId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const intake = await getIntake(tenantId);
  if (!intake.channels.api) {
    await logSignals(tenantId, [{ channel: 'api', channel_ref: '/api/events', status: 'rejected', error: CHANNEL_OFF }]);
    return NextResponse.json({ error: 'channel_disabled', message: CHANNEL_OFF }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const parsed = z.array(GenericEventSchema).max(200).safeParse(Array.isArray(body) ? body : [body]);
  if (!parsed.success) {
    const err = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    const items = Array.isArray(body) ? body.slice(0, 200) : [body];
    await logSignals(tenantId, items.map((it) => ({ channel: 'api' as const, channel_ref: '/api/events', status: 'rejected' as const, ...guessNames(it), error: err, payload: it })));
    return NextResponse.json({ error: 'invalid_payload', issues: parsed.error.issues }, { status: 400 });
  }
  const db = createAdminClient();
  const results: IngestResult[] = [];
  const rawItems: any[] = Array.isArray(body) ? body : [body];
  for (const [i, item] of parsed.data.entries()) {
    results.push(await ingestEvent(db, tenantId, { ...item, source: item.event.source ?? 'api', raw: item, about: readAbout(rawItems[i]), details: readDetails(rawItems[i]) }, intake));
  }
  await logSignals(tenantId, parsed.data.map((item, i) => ({ channel: 'api' as const, channel_ref: '/api/events', status: results[i].status, event_id: results[i].event_id,
    company_id: results[i].company_id, company_name: item.company.name, title: item.event.title, error: results[i].error, payload: item })));
  const fresh = results.filter((r) => r.status === 'created' && r.company_id).map((r) => r.company_id!);
  if (fresh.length) after(() => autoEvaluateFit(tenantId, fresh, { max: 10 }).then(() => undefined));
  const failed = results.filter((r) => r.status === 'error').length;
  return NextResponse.json({ results }, { status: failed === results.length ? 500 : 200 });
}
