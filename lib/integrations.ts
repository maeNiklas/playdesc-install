import 'server-only';
import { decrypt } from './crypto';
import { createAdminClient } from './supabase/admin';

export type Provider = 'hubspot' | 'attio' | 'openai' | 'anthropic' | 'linkupapi' | 'clay' | 'slack';
export type Kind = 'crm' | 'ai' | 'data' | 'enrich' | 'notify';
export const PROVIDERS: Record<Provider, { label: string; kind: Kind }> = {
  hubspot: { label: 'HubSpot', kind: 'crm' },
  attio: { label: 'Attio', kind: 'crm' },
  openai: { label: 'ChatGPT (OpenAI)', kind: 'ai' },
  anthropic: { label: 'Claude (Anthropic)', kind: 'ai' },
  linkupapi: { label: 'LinkupAPI (LinkedIn)', kind: 'data' },
  clay: { label: 'Clay', kind: 'enrich' },
  slack: { label: 'Slack', kind: 'notify' },
};

export type IntegrationRow = {
  provider: Provider; kind: Kind; secret_hint: string | null; config: Record<string, any>;
  last_sync_at: string | null; last_error: string | null; connected_by: string | null; updated_at: string;
};

export async function listIntegrations(tenantId: string): Promise<IntegrationRow[]> {
  const { data } = await createAdminClient().from('tenant_integrations')
    .select('provider, kind, secret_hint, config, last_sync_at, last_error, connected_by, updated_at').eq('tenant_id', tenantId);
  return (data ?? []) as IntegrationRow[];
}

export async function getIntegrationWithSecret(tenantId: string, filter: { provider?: Provider; kind?: Kind }) {
  let q = createAdminClient().from('tenant_integrations').select('provider, kind, secret_enc, config').eq('tenant_id', tenantId);
  if (filter.provider) q = q.eq('provider', filter.provider);
  if (filter.kind) q = q.eq('kind', filter.kind);
  const { data } = await q.order('updated_at', { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  return { provider: data.provider as Provider, config: (data.config ?? {}) as Record<string, any>, secret: decrypt(data.secret_enc) };
}

export async function markIntegration(tenantId: string, provider: Provider, patch: Record<string, unknown>) {
  await createAdminClient().from('tenant_integrations').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('provider', provider);
}
