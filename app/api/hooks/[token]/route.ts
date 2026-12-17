import { after, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { autoEvaluateFit } from '@/lib/auto-fit';
import { ingestEvent } from '@/lib/ingest';
import { fromClay } from '@/lib/normalize';
import { createAdminClient } from '@/lib/supabase/admin';
import { recordWebhookCall, resolveWebhook } from '@/lib/webhooks';
import { guessNames, logSignals, type LogEntry } from '@/lib/signal-log';
import { applyMapping, CHANNEL_OFF, getIntake, parseMapping } from '@/lib/intake';

export const maxDuration = 300;
const MAX_ITEMS = 200;

/** GET /api/hooks/<token> – kontrollerar att webhook-URL:en fungerar. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const hook = await resolveWebhook(token);
  if (!hook) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json({ ok: true, webhook: hook.name, account: hook.tenants?.name ?? null, active: hook.active });
}

/**
 * POST /api/hooks/<token> – tar emot en eller flera signaler. URL:en är hemlig och knuten till en kund.
 * Body: ett objekt, en lista, eller { signals | events | records | data: [...] }. Platta fält (company_name,
 * signal_title …) eller { company, contact, event }. Webhookens standardtyp/-relevans används när fältet saknas.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const hook = await resolveWebhook(token);
  if (!hook) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (!hook.active) return NextResponse.json({ error: 'webhook_disabled' }, { status: 403 });
  const intake = await getIntake(hook.tenant_id);
  if (!intake.channels.webhook) {
    await logSignals(hook.tenant_id, [{ channel: 'webhook', channel_ref: hook.name, status: 'rejected', error: CHANNEL_OFF }]);
    return NextResponse.json({ error: 'channel_disabled', message: CHANNEL_OFF }, { status: 403 });
  }
  const mapping = parseMapping(hook.mapping);

  const text = await req.text();
  let body: any;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!body || typeof body !== 'object') {
    await recordWebhookCall(hook.id, hook, 0, 'Body is not valid JSON');
    await logSignals(hook.tenant_id, [{ channel: 'webhook', channel_ref: hook.name, status: 'rejected', error: 'Body is not valid JSON', payload: text ? { body: text.slice(0, 5000) } : null }]);
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  const list: unknown[] = Array.isArray(body) ? body
    : ['signals', 'events', 'records', 'data', 'items'].map((k) => body[k]).find(Array.isArray) ?? [body];
  if (list.length > MAX_ITEMS) return NextResponse.json({ error: 'too_many_items', max: MAX_ITEMS }, { status: 413 });

  const db = createAdminClient();
  const results: { status: string; event_id?: string; company_id?: string; error?: string }[] = [];
  const log: LogEntry[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') {
      results.push({ status: 'error', error: 'item is not an object' });
      log.push({ channel: 'webhook', channel_ref: hook.name, status: 'rejected', error: 'item is not an object', payload: raw });
      continue;
    }
    const item = raw as Record<string, any>;
    try {
      const m = applyMapping(item, mapping);
      const n = { ...fromClay(m.flat), about: m.about, details: m.details };
      const typeGiven = Boolean(item.event?.type ?? item.signal?.type ?? item.signal_type ?? item.type ?? item.event_type);
      if (!typeGiven && hook.default_type) n.event.type = hook.default_type as typeof n.event.type;
      if (!n.event.relevance && hook.default_relevance) (n.event as any).relevance = hook.default_relevance;
      const source = (n.event.source && n.event.source !== 'clay' ? n.event.source : 'api');
      const r = await ingestEvent(db, hook.tenant_id, { ...n, source, event: { ...n.event, source }, raw: { via: 'webhook', webhook: hook.name, webhook_id: hook.id, payload: item } }, intake);
      results.push(r);
      log.push({ channel: 'webhook', channel_ref: hook.name, status: r.status, event_id: r.event_id, company_id: r.company_id, company_name: n.company.name, title: n.event.title, error: r.error, payload: item });
    } catch (e: any) {
      const zod = e instanceof ZodError;
      const err = zod ? e.issues.map((i: any) => `${i.path.join('.')}: ${i.message}`).join('; ') : String(e?.message ?? e);
      results.push({ status: 'error', error: err });
      log.push({ channel: 'webhook', channel_ref: hook.name, status: zod ? 'rejected' : 'error', ...guessNames(applyMapping(item, mapping).flat), error: err, payload: item });
    }
  }
  await logSignals(hook.tenant_id, log);
  const created = results.filter((r) => r.status === 'created');
  const errors = results.filter((r) => r.status === 'error');
  await recordWebhookCall(hook.id, hook, created.length, errors.length ? `${errors.length} of ${results.length} failed: ${errors[0].error}` : null);
  const fresh = created.map((r) => r.company_id!).filter(Boolean);
  if (fresh.length) after(() => autoEvaluateFit(hook.tenant_id, fresh, { max: 10 }).then(() => undefined));
  return NextResponse.json(
    { webhook: hook.name, received: results.length, created: created.length, duplicates: results.filter((r) => r.status === 'duplicate').length, errors: errors.length, results },
    { status: errors.length && errors.length === results.length ? 422 : 200 },
  );
}
