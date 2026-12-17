import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { createAdminClient } from './supabase/admin';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const slugSource = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'api';

export type ApiKeyRow = { id: string; name: string; source: string; key_prefix: string; created_by: string | null; created_at: string; last_used_at: string | null; use_count: number; revoked_at: string | null };

export async function listApiKeys(tenantId: string): Promise<ApiKeyRow[]> {
  const { data } = await createAdminClient().from('api_keys').select('id, name, source, key_prefix, created_by, created_at, last_used_at, use_count, revoked_at')
    .eq('tenant_id', tenantId).order('created_at');
  return (data ?? []) as ApiKeyRow[];
}

/** Skapar en nyckel och returnerar den EN gång (bara hashen sparas). */
export async function createApiKey(tenantId: string, name: string, by: string) {
  const key = 'pdk_' + randomBytes(24).toString('base64url');
  const { error } = await createAdminClient().from('api_keys').insert({
    tenant_id: tenantId, name: name.slice(0, 80), source: slugSource(name), key_hash: sha(key), key_prefix: key.slice(0, 10), created_by: by,
  });
  if (error) throw new Error(error.message);
  return key;
}

export async function revokeApiKey(tenantId: string, id: string) {
  await createAdminClient().from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', id);
}

/** Läser nyckeln från Authorization: Bearer … eller x-api-key. */
export async function authApiKey(req: Request) {
  const given = (req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? req.headers.get('x-api-key') ?? '').trim();
  if (!given.startsWith('pdk_') || given.length < 20) return null;
  const db = createAdminClient();
  const { data } = await db.from('api_keys').select('id, tenant_id, name, source, use_count, revoked_at, tenants(name)').eq('key_hash', sha(given)).maybeSingle();
  if (!data || data.revoked_at) return null;
  await db.from('api_keys').update({ last_used_at: new Date().toISOString(), use_count: (data.use_count ?? 0) + 1 }).eq('id', data.id);
  return { keyId: data.id as string, tenantId: data.tenant_id as string, name: data.name as string, source: data.source as string, account: (data.tenants as any)?.name ?? null };
}
