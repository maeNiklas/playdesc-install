import 'server-only';
import { getIntegrationWithSecret, markIntegration } from './integrations';
import { createAdminClient } from './supabase/admin';
import { SOURCE_LABELS, TYPE_LABELS } from './desk';
import { getSignalSensitivity } from './icp';
import { passesSensitivity } from './sensitivity';
import { appOrigin } from './env';
import { track, trackError } from '@/lib/tenant-jobs';

export type SlackMode = 'sensitivity' | 'all' | 'off';
export const SLACK_MODES: Record<SlackMode, string> = {
  sensitivity: 'New signals that pass your signal sensitivity',
  all: 'All new signals',
  off: 'Only when I click “Send to Slack”',
};

/** Validerar en Slack Incoming Webhook-URL (https://hooks.slack.com/services/…). */
export function parseSlackWebhook(raw: string): { url: string } | { error: string } {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { error: 'Paste the full webhook URL from Slack (it starts with https://hooks.slack.com/services/).' }; }
  if (u.protocol !== 'https:' || u.hostname !== 'hooks.slack.com' || !/^\/(services|workflows|triggers)\//.test(u.pathname)) {
    return { error: 'That is not a Slack Incoming Webhook URL – it should start with https://hooks.slack.com/services/.' };
  }
  return { url: u.toString() };
}

export async function postToSlack(url: string, payload: Record<string, unknown>) {
  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000), cache: 'no-store',
  });
  if (!res.ok) {
    const t = (await res.text().catch(() => '')).slice(0, 120);
    throw new Error(res.status === 404 || /no_service|channel_not_found|invalid_token/.test(t)
      ? 'Slack does not recognise the webhook – it may have been removed. Create a new one and reconnect.'
      : `Slack answered ${res.status}${t ? ` (${t})` : ''}`);
  }
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type EventForSlack = {
  id: string; title: string; summary: string | null; url: string | null; type: string; source: string; occurred_at: string; company_id: string;
  companies: { name: string; domain: string | null; fit_grade: string | null; fit_score: number | null } | null;
  contacts: { full_name: string; title: string | null } | null;
};

function signalMessage(e: EventForSlack, link: string) {
  const co = e.companies;
  const facts = [
    TYPE_LABELS[e.type as keyof typeof TYPE_LABELS] ?? e.type,
    co?.fit_grade ? `ICP ${co.fit_grade}${co.fit_score != null ? ` (${co.fit_score})` : ''}` : null,
    SOURCE_LABELS[e.source] ?? e.source,
    e.occurred_at.slice(0, 10),
  ].filter(Boolean).join('  ·  ');
  const company = `${esc(co?.name ?? 'Unknown company')}${co?.domain ? ` (${esc(co.domain)})` : ''}`;
  const blocks: Record<string, unknown>[] = [
    { type: 'section', text: { type: 'mrkdwn', text: `*${company}*\n${esc(e.title)}${e.summary ? `\n${esc(cut(e.summary, 600))}` : ''}` } },
  ];
  if (e.contacts?.full_name) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: `👤 ${esc(e.contacts.full_name)}${e.contacts.title ? `, ${esc(e.contacts.title)}` : ''}` }] });
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: facts }] });
  const buttons: Record<string, unknown>[] = [{ type: 'button', text: { type: 'plain_text', text: 'Open in playdesc' }, url: link, style: 'primary' }];
  if (e.url && /^https?:\/\//.test(e.url)) buttons.push({ type: 'button', text: { type: 'plain_text', text: 'Source' }, url: e.url });
  blocks.push({ type: 'actions', elements: buttons });
  return { text: `New signal – ${co?.name ?? ''}: ${e.title}`, blocks, unfurl_links: false, unfurl_media: false };
}

const EVENT_SEL = 'id, received_at, title, summary, url, type, source, occurred_at, company_id, base_score, relevance, details, companies(name, domain, fit_grade, fit_score, icp_fit, fit_disqualified, hyperfocus_at), contacts(full_name, title)';

async function tenantSlug(tenantId: string) {
  const { data } = await createAdminClient().from('tenants').select('slug').eq('id', tenantId).maybeSingle();
  return (data?.slug as string) ?? '';
}

/** Skickar en signal till Slack manuellt (knappen i desken). */
export async function sendSignalToSlack(tenantId: string, eventId: string, origin: string) {
  const intg = await getIntegrationWithSecret(tenantId, { provider: 'slack' });
  if (!intg) return { error: 'Slack is not connected. An admin can connect it under Settings → Integrations.' };
  const db = createAdminClient();
  const { data: e } = await db.from('events').select(EVENT_SEL).eq('id', eventId).eq('tenant_id', tenantId).maybeSingle();
  if (!e) return { error: 'Signal not found.' };
  const slug = await tenantSlug(tenantId);
  try {
    await postToSlack(intg.secret, signalMessage(e as unknown as EventForSlack, `${origin}/t/${slug}?company=${(e as any).company_id}`));
  } catch (err: any) {
    return { error: String(err?.message ?? err).slice(0, 200) };
  }
  await db.from('events').update({ slack_sent_at: new Date().toISOString() }).eq('id', eventId);
  return { ok: true };
}

export async function testSlack(url: string, tenantName: string) {
  await postToSlack(url, { text: `✅ playdesc is connected – signals for ${tenantName} will be posted in this channel.` });
}

/**
 * Cron: postar nya signaler i Slack för kunder med automatisk postning.
 * Bara signaler som kommit in efter att Slack kopplades, max 15 per kund och körning.
 */
export async function dispatchSlack(deadline = Date.now() + 120_000) {
  const db = createAdminClient();
  const { data: rows } = await db.from('tenant_integrations').select('tenant_id, config, updated_at').eq('provider', 'slack');
  const out: Record<string, number | string> = {};
  for (const r of rows ?? []) {
    if (Date.now() > deadline) break;
    const mode = (r.config?.mode ?? 'sensitivity') as SlackMode;
    if (mode === 'off') continue;
    const intg = await getIntegrationWithSecret(r.tenant_id, { provider: 'slack' });
    if (!intg) continue;
    const since = (r.config?.since as string) ?? r.updated_at;
    const { data: evs } = await db.from('events').select(EVENT_SEL)
      .eq('tenant_id', r.tenant_id).is('slack_sent_at', null).gte('received_at', since).in('status', ['new', 'seen'])
      .or('review_status.is.null,review_status.eq.ok').order('received_at', { ascending: true }).limit(60);
    if (!evs?.length) continue;
    const level = mode === 'sensitivity' ? await getSignalSensitivity(r.tenant_id) : null;
    const slug = await tenantSlug(r.tenant_id);
    const origin = appOrigin();
    let sent = 0;
    const skip: string[] = [];
    for (const e of evs as any[]) {
      if (level && !passesSensitivity(e, e.companies ?? undefined, level)) {
        // Ge ICP-bedömningen tid att bli klar (den kan lyfta signalen) innan den räknas som för svag.
        if (Date.now() - new Date(e.received_at).getTime() > 15 * 60_000) skip.push(e.id);
        continue;
      }
      if (sent >= 15 || Date.now() > deadline) break;
      try {
        await postToSlack(intg.secret, signalMessage(e, `${origin}/t/${slug}?company=${e.company_id}`));
        await db.from('events').update({ slack_sent_at: new Date().toISOString() }).eq('id', e.id);
        sent++;
        track(r.tenant_id, 'slack_posted');
      } catch (err: any) {
        await markIntegration(r.tenant_id, 'slack', { last_error: String(err?.message ?? err).slice(0, 300) });
        out[r.tenant_id] = 'error';
        trackError(r.tenant_id, `Slack posting failed: ${String(err?.message ?? err)}`);
        break;
      }
    }
    // Signaler under känsligheten markeras så att de inte kontrolleras igen (de kan fortfarande skickas manuellt).
    if (skip.length) await db.from('events').update({ slack_sent_at: '1970-01-01T00:00:00Z' }).in('id', skip);
    if (sent && out[r.tenant_id] !== 'error') await markIntegration(r.tenant_id, 'slack', { last_error: null, last_sync_at: new Date().toISOString() });
    if (out[r.tenant_id] !== 'error') out[r.tenant_id] = sent;
  }
  return out;
}
