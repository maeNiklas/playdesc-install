'use server';

import { getTenantContext } from '@/lib/auth';
import { getSendingSettings, sendingStop } from '@/lib/sending-settings';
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

/** Skickar ett svar i en LinkedIn-konversation. */
export async function sendReply(slug: string, conversationId: string, text: string): Promise<{ ok?: true; error?: string }> {
  const ctx = await getTenantContext(slug);
  const body = String(text ?? '').trim();
  if (!body) return { error: 'Write a reply first.' };
  if (body.length > 8000) return { error: 'The reply is too long (max 8,000 characters).' };
  const stop = sendingStop(await getSendingSettings(ctx.tenant.id));
  if (stop) return { error: `Not sent. ${stop}, so nothing leaves playdesc. Change it under Settings → Sending rules, or reply directly on LinkedIn.` };
  const li = await getLinkup(ctx.tenant.id);
  if (!li?.accountId) return { error: 'LinkedIn is not connected. Connect it under Settings → Integrations.' };
  try {
    await li.replyInConversation(conversationId, body);
    await li.ok();
    return { ok: true };
  } catch (e) {
    await li.fail(e);
    return { error: `LinkedIn did not accept the reply: ${String((e as any)?.message ?? e).slice(0, 200)}` };
  }
}
