import { NextResponse, type NextRequest } from 'next/server';
import { siteOrigin } from '@/lib/env';
import { connectMailbox, isMailProvider } from '@/lib/mailbox';
import { createClient } from '@/lib/supabase/server';

/** Tar emot OAuth-svaret från Google/Microsoft och sparar kontot. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const url = new URL(req.url);
  const origin = siteOrigin(url.origin);
  let saved: { state?: string; back?: string } = {};
  try { saved = JSON.parse(req.cookies.get('pd_mailbox_oauth')?.value ?? '{}'); } catch {}
  const back = saved.back && saved.back.startsWith('/') && !saved.back.startsWith('//') ? saved.back : '/';
  const done = (status: string, msg?: string) => {
    const to = new URL(`${origin}${back}`);
    to.searchParams.set('mailbox', status);
    if (msg) to.searchParams.set('mailbox_msg', msg.slice(0, 200));
    const res = NextResponse.redirect(to);
    res.cookies.set('pd_mailbox_oauth', '', { path: '/api/mailbox', maxAge: 0 });
    return res;
  };
  if (!isMailProvider(provider)) return done('error', 'Unknown provider.');
  if (url.searchParams.get('error')) return done('error', url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? 'Cancelled.');
  const code = url.searchParams.get('code');
  if (!code || !saved.state || url.searchParams.get('state') !== saved.state) return done('error', 'The sign-in session expired. Try again.');
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user?.email) return NextResponse.redirect(`${origin}/login`);
  try {
    const address = await connectMailbox(provider, user.email, code, `${origin}/api/mailbox/${provider}/callback`);
    return done('connected', address);
  } catch (e: any) {
    return done('error', String(e?.message ?? e));
  }
}
