'use server';

import { getTenantContext } from '@/lib/auth';
import { buildBrief, latestBrief, type Brief } from '@/lib/precontact';

/** Kör "Before you reach out" – kollar alla kopplade källor för bolaget. */
export async function runBrief(slug: string, companyId: string): Promise<{ brief?: Brief; error?: string }> {
  const ctx = await getTenantContext(slug);
  try { return { brief: await buildBrief(ctx.tenant.id, companyId, ctx.email) }; }
  catch (e) { return { error: String((e as any)?.message ?? e).slice(0, 300) }; }
}

export async function getLatestBrief(slug: string, companyId: string): Promise<{ brief: Brief | null }> {
  const ctx = await getTenantContext(slug);
  return { brief: await latestBrief(ctx.tenant.id, companyId) };
}
