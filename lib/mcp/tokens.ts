import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { decrypt, encrypt } from '../crypto';
import { createAdminClient } from '../supabase/admin';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function getMcpToken(tenantId: string, email: string) {
  const { data } = await createAdminClient().from('mcp_tokens').select('token_enc, created_at, last_used_at, use_count')
    .eq('tenant_id', tenantId).eq('user_email', email).maybeSingle();
  if (!data) return null;
  return { token: decrypt(data.token_enc), created_at: data.created_at, last_used_at: data.last_used_at, use_count: data.use_count };
}

export async function createMcpToken(tenantId: string, email: string) {
  const token = 'pd_' + randomBytes(24).toString('base64url');
  await createAdminClient().from('mcp_tokens').upsert(
    { tenant_id: tenantId, user_email: email, token_hash: sha(token), token_enc: encrypt(token), created_at: new Date().toISOString(), last_used_at: null, use_count: 0 },
    { onConflict: 'tenant_id,user_email' },
  );
  return token;
}

export async function revokeMcpToken(tenantId: string, email: string) {
  await createAdminClient().from('mcp_tokens').delete().eq('tenant_id', tenantId).eq('user_email', email);
}

export async function resolveMcpToken(token: string) {
  if (!token?.startsWith('pd_') || token.length < 20) return null;
  const db = createAdminClient();
  const { data: t } = await db.from('mcp_tokens').select('id, tenant_id, user_email, use_count, tenants(id, name, slug)').eq('token_hash', sha(token)).maybeSingle();
  if (!t || !t.tenants) return null;
  const [{ data: m }, { data: pa }] = await Promise.all([
    db.from('memberships').select('role').eq('tenant_id', t.tenant_id).eq('email', t.user_email).maybeSingle(),
    db.from('platform_admins').select('email').eq('email', t.user_email).maybeSingle(),
  ]);
  if (!m && !pa) return null;
  await db.from('mcp_tokens').update({ last_used_at: new Date().toISOString(), use_count: (t.use_count ?? 0) + 1 }).eq('id', t.id);
  const tenant = t.tenants as unknown as { id: string; name: string; slug: string };
  return { tenant, email: t.user_email as string };
}
