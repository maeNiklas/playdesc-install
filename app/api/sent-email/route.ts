import { NextResponse } from 'next/server';
import { getTenantContext } from '@/lib/auth';
import { readSentMail } from '@/lib/mailbox';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** Texten i ett skickat mejl. Bara avsändaren själv kan läsa den, och den hämtas ur avsändarens egen brevlåda. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (typeof b?.slug !== 'string' || typeof b?.id !== 'string') return NextResponse.json({ error: 'Bad request.' }, { status: 400 });
  const ctx = await getTenantContext(b.slug);
  const { data: s } = await createAdminClient().from('email_sends').select('to_email, from_address, subject, sent_at, provider, provider_message_id')
    .eq('tenant_id', ctx.tenant.id).eq('user_email', ctx.email).eq('id', b.id).maybeSingle();
  if (!s) return NextResponse.json({ error: 'The email was not found.' }, { status: 404 });
  try {
    return NextResponse.json(await readSentMail(ctx.email, { from: s.from_address, to: s.to_email, subject: s.subject, sentAt: s.sent_at, provider: s.provider, id: s.provider_message_id }));
  } catch (e: any) { return NextResponse.json({ error: String(e?.message ?? e).slice(0, 300) }); }
}
