'use server';

import { getTenantContext } from '@/lib/auth';
import { getLinkup, type LinkedInMessage } from '@/lib/linkup';

/** Hämtar en LinkedIn-konversation för inboxen. Markerar den inte som läst på LinkedIn. */
export async function loadConversation(slug: string, conversationId: string): Promise<{ messages?: LinkedInMessage[]; error?: string }> {
  const ctx = await getTenantContext(slug);
  const li = await getLinkup(ctx.tenant.id);
  if (!li?.accountId) return { error: 'LinkedIn is not connected. Connect it under Settings → Integrations.' };
  try {
    return { messages: await li.getConversation(conversationId) };
  } catch (e) {
    return { error: `Could not load the conversation from LinkedIn: ${String((e as any)?.message ?? e).slice(0, 200)}` };
  }
}
