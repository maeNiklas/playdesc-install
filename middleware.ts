import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';

export async function middleware(request: NextRequest) {
  // Databasen är inte kopplad ännu – visa uppsättningssidan
  if (!isConfigured) {
    if (request.nextUrl.pathname === '/setup') return NextResponse.next();
    if (request.nextUrl.pathname.startsWith('/api/')) return NextResponse.json({ error: 'not_configured' }, { status: 503 });
    const url = request.nextUrl.clone();
    url.pathname = '/setup';
    return NextResponse.redirect(url);
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  // getClaims verifierar JWT:n lokalt (och förnyar sessionen vid behov) utan ett anrop till Supabase Auth.
  let user: { email?: string } | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    user = (data?.claims as { email?: string } | undefined) ?? null;
  } catch { user = null; }
  if (!user) user = (await supabase.auth.getUser()).data.user;

  const path = request.nextUrl.pathname;
  const isPublic = path === '/' || path.startsWith('/login') || path.startsWith('/auth') || path.startsWith('/api/') || path === '/privacy' || path === '/setup' || path.startsWith('/call-list/') || path.startsWith('/.well-known/');
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|brand/).*)'],
};
