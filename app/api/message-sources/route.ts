import { NextResponse } from 'next/server';
import { getAi } from '@/lib/ai';
import { getTenantContext } from '@/lib/auth';
import { explainMessage } from '@/lib/message-sources';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

/** Källorna bakom ett meddelande. En egen route (inte server action) så att den inte blockerar skicka-knappen medan den arbetar. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b?.slug || !b?.contactId || !b?.texts || typeof b.texts !== 'object') return NextResponse.json({ error: 'Bad request.' }, { status: 400 });
  const ctx = await getTenantContext(String(b.slug));
  const ai = await getAi(ctx.tenant.id);
  if (!ai) return NextResponse.json({ error: 'No AI is connected.' });
  const texts: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.texts).slice(0, 6)) if (typeof v === 'string' && v.trim()) texts[k.slice(0, 40)] = v.slice(0, 6000);
  if (!Object.keys(texts).length) return NextResponse.json({ error: 'The message is empty.' });
  try { return NextResponse.json(await explainMessage(ai, ctx.tenant.id, ctx.tenant.slug, ctx.email, String(b.contactId), texts)); }
  catch (e: any) { return NextResponse.json({ error: String(e?.message ?? e).slice(0, 200) }); }
}
