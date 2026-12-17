import { after, NextResponse } from 'next/server';
import { autoEvaluateFit } from '@/lib/auto-fit';
import { ZodError } from 'zod';
import { ingestEvent, tenantFromApiKey } from '@/lib/ingest';
import { fromClay } from '@/lib/normalize';
import { createAdminClient } from '@/lib/supabase/admin';
import { guessNames, logSignals } from '@/lib/signal-log';
import { applyMapping, CHANNEL_OFF, getIntake } from '@/lib/intake';

export const maxDuration = 300;

/** POST /api/ingest/clay – från en HTTP API-kolumn i Clay, en rad i taget. Header x-api-key: kundens API-nyckel. */
export async function POST(req: Request) {
  const tenantId = await tenantFromApiKey(req);
  if (!tenantId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const intake = await getIntake(tenantId);
  if (!intake.channels.api) {
    await logSignals(tenantId, [{ channel: 'clay', status: 'rejected', error: CHANNEL_OFF }]);
    return NextResponse.json({ error: 'channel_disabled', message: CHANNEL_OFF }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    await logSignals(tenantId, [{ channel: 'clay', status: 'rejected', error: 'Body is not valid JSON' }]);
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  try {
    const m = applyMapping(body, null);
    const n = { ...fromClay(m.flat), about: m.about, details: m.details };
    const result = await ingestEvent(createAdminClient(), tenantId, n, intake);
    await logSignals(tenantId, [{ channel: 'clay', status: result.status, event_id: result.event_id, company_id: result.company_id, company_name: n.company.name, title: n.event.title, error: result.error, payload: body }]);
    if (result.status === 'created' && result.company_id) after(() => autoEvaluateFit(tenantId, [result.company_id!]).then(() => undefined));
    return NextResponse.json(result, { status: result.status === 'error' ? 500 : 200 });
  } catch (e) {
    if (e instanceof ZodError) {
      await logSignals(tenantId, [{ channel: 'clay', status: 'rejected', ...guessNames(body), error: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), payload: body }]);
      return NextResponse.json({ error: 'invalid_payload', issues: e.issues }, { status: 400 });
    }
    throw e;
  }
}
