import 'server-only';
import { after, NextResponse } from 'next/server';
import type { z } from 'zod';
import { authApiKey } from './api-keys';
import { autoEvaluateFit } from './auto-fit';
import type { Result } from './external-api';
import { itemsFrom } from './external-api';
import { createAdminClient } from './supabase/admin';
import { guessNames, logSignals, type LogEntry } from './signal-log';
import { CHANNEL_OFF, getIntake } from './intake';

/** Gemensam hantering för POST /api/v1/<resurs>: auth, validering, batch, svar och ICP-bedömning av nya bolag. */
export async function handleBatch<S extends z.ZodTypeAny>(req: Request, key: string, schema: S, max: number,
  fn: (db: ReturnType<typeof createAdminClient>, tenantId: string, source: string, item: z.infer<S>) => Promise<Result>, opts: { fit?: boolean; log?: boolean; channel?: 'api' } = {}) {
  const auth = await authApiKey(req);
  if (!auth) return NextResponse.json({ error: 'unauthorized', message: 'Send a valid API key as "Authorization: Bearer pdk_…".' }, { status: 401 });
  if (opts.channel && !(await getIntake(auth.tenantId)).channels[opts.channel]) {
    if (opts.log) await logSignals(auth.tenantId, [{ channel: 'api', channel_ref: auth.name, status: 'rejected', error: CHANNEL_OFF }]);
    return NextResponse.json({ error: 'channel_disabled', message: CHANNEL_OFF }, { status: 403 });
  }
  const body = await req.json().catch(() => undefined);
  const items = itemsFrom(body, key);
  if (!items) {
    if (opts.log) await logSignals(auth.tenantId, [{ channel: 'api', channel_ref: auth.name, status: 'rejected', error: `Body is not valid JSON or has no "${key}" list`, payload: body ?? null }]);
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  if (items.length > max) return NextResponse.json({ error: 'too_many_items', max }, { status: 413 });
  const source = auth.source;
  const db = createAdminClient();
  const results: Result[] = [];
  for (const raw of items) {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      results.push({ id: (raw as any)?.id, status: 'error', error: parsed.error.issues.map((i: any) => `${i.path.join('.') || 'item'}: ${i.message}`).join('; ') });
      continue;
    }
    try { results.push(await fn(db, auth.tenantId, source, parsed.data)); }
    catch (e: any) { results.push({ id: (raw as any)?.id, status: 'error', error: String(e?.message ?? e) }); }
  }
  if (opts.log) {
    const entries: LogEntry[] = items.map((raw, i) => {
      const r = results[i];
      const status = r.status === 'error' && !schema.safeParse(raw).success ? 'rejected' : r.status;
      return { channel: 'api', channel_ref: auth.name, status, event_id: r.status !== 'error' ? r.playdesc_id : null, company_id: r.company_id, ...guessNames(raw), error: r.error, payload: raw };
    });
    await logSignals(auth.tenantId, entries);
  }
  if (opts.fit) {
    const fresh = [...new Set(results.filter((r) => r.status === 'created' && r.company_id).map((r) => r.company_id!))];
    if (fresh.length) after(() => autoEvaluateFit(auth.tenantId, fresh, { max: 10 }).then(() => undefined));
  }
  const n = (s: string) => results.filter((r) => r.status === s).length;
  const summary = { source, received: results.length, created: n('created'), updated: n('updated'), duplicates: n('duplicate'), errors: n('error') };
  return NextResponse.json({ ...summary, results }, { status: summary.errors && summary.errors === results.length ? 422 : 200 });
}
