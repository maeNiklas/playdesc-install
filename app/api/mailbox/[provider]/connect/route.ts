import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { siteOrigin } from '@/lib/env';
import { authorizeUrl, isMailProvider, providerConfigured } from '@/lib/mailbox';
import { createClient } from '@/lib/supabase/server';

/** Startar OAuth-anslutning av användarens e-postkonto. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const url = new URL(req.url);
  const origin = siteOrigin(url.origin);
  const back = url.searchParams.get('return') ?? '/';
  const safeBack = back.startsWith('/') && !back.startsWith('//') ? back : '/';
  if (!isMailProvider(provider) || !providerConfigured(provider)) return NextResponse.redirect(`${origin}${safeBack}?mailbox=not_configured`);
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user?.email) return NextResponse.redirect(`${origin}/login`);
  const state = randomBytes(24).toString('base64url');
  const res = NextResponse.redirect(authorizeUrl(provider, `${origin}/api/mailbox/${provider}/callback`, state));
  res.cookies.set('pd_mailbox_oauth', JSON.stringify({ state, back: safeBack }), { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/mailbox', maxAge: 600 });
  return res;
}
