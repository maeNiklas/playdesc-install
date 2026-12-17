import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { decrypt, encrypt } from './crypto';
import { EVENT_TYPES } from './scoring';
import { createAdminClient } from './supabase/admin';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = () => 'wh_' + randomBytes(24).toString('base64url');

export type WebhookRow = {
  id: string; name: string; description: string | null; default_type: string | null; default_relevance: string | null;
  active: boolean; created_by: string | null; created_at: string; last_used_at: string | null; use_count: number;
  signal_count: number; last_status: string | null; last_error: string | null; token: string; mapping: unknown;
};

export async function listWebhooks(tenantId: string): Promise<WebhookRow[]> {
  const { data } = await createAdminClient().from('webhooks')
    .select('id, name, description, default_type, default_relevance, active, created_by, created_at, last_used_at, use_count, signal_count, last_status, last_error, mapping, token_enc')
    .eq('tenant_id', tenantId).order('created_at');
  return (data ?? []).map(({ token_enc, ...w }: any) => ({ ...w, token: decrypt(token_enc) }));
}

export const cleanType = (v: unknown) => ((EVENT_TYPES as readonly string[]).includes(String(v)) ? String(v) : null);
export const cleanRelevance = (v: unknown) => (['strong', 'medium', 'weak'].includes(String(v)) ? String(v) : null);

export async function createWebhook(tenantId: string, by: string, input: { name: string; description?: string; defaultType?: string; defaultRelevance?: string }) {
  const token = newToken();
  const { error } = await createAdminClient().from('webhooks').insert({
    tenant_id: tenantId, name: input.name.slice(0, 80), description: input.description?.slice(0, 500) || null,
    default_type: cleanType(input.defaultType), default_relevance: cleanRelevance(input.defaultRelevance),
    token_hash: sha(token), token_enc: encrypt(token), created_by: by,
  });
  if (error) throw new Error(error.message);
  return token;
}

export async function rotateWebhook(tenantId: string, id: string) {
  const token = newToken();
  await createAdminClient().from('webhooks').update({ token_hash: sha(token), token_enc: encrypt(token) }).eq('tenant_id', tenantId).eq('id', id);
}

export async function updateWebhook(tenantId: string, id: string, patch: Record<string, unknown>) {
  await createAdminClient().from('webhooks').update(patch).eq('tenant_id', tenantId).eq('id', id);
}

export async function deleteWebhook(tenantId: string, id: string) {
  await createAdminClient().from('webhooks').delete().eq('tenant_id', tenantId).eq('id', id);
}

export async function resolveWebhook(token: string) {
  if (!token?.startsWith('wh_') || token.length < 20) return null;
  const { data } = await createAdminClient().from('webhooks')
    .select('id, tenant_id, name, default_type, default_relevance, active, use_count, signal_count, mapping, tenants(name)')
    .eq('token_hash', sha(token)).maybeSingle();
  return data as null | { id: string; tenant_id: string; name: string; default_type: string | null; default_relevance: string | null; active: boolean; use_count: number; signal_count: number; mapping: unknown; tenants: { name: string } | null };
}

export async function recordWebhookCall(id: string, prev: { use_count: number; signal_count: number }, created: number, error: string | null) {
  await createAdminClient().from('webhooks').update({
    last_used_at: new Date().toISOString(), use_count: (prev.use_count ?? 0) + 1, signal_count: (prev.signal_count ?? 0) + created,
    last_status: error ? 'error' : 'ok', last_error: error ? error.slice(0, 400) : null,
  }).eq('id', id);
}
