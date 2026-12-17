import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

/** Tar emot inloggning (e-postlänk, Google eller Microsoft). Bara inbjudna konton släpps in. */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  if (!code) return NextResponse.redirect(`${origin}/login?error=auth`);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user?.email) return NextResponse.redirect(`${origin}/login?error=auth`);

  const email = data.user.email.toLowerCase();
  const admin = createAdminClient();
  const [{ data: pa }, { data: m }] = await Promise.all([
    admin.from('platform_admins').select('email').eq('email', email).maybeSingle(),
    admin.from('memberships').select('id').eq('email', email).limit(1).maybeSingle(),
  ]);
  if (!pa && !m) {
    await supabase.auth.signOut();
    return NextResponse.redirect(`${origin}/login?error=not_invited`);
  }
  return NextResponse.redirect(`${origin}/`);
}
