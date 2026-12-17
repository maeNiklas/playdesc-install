import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { getContext } from '@/lib/auth';
import { signOut } from './session-actions';
import { BrandLogo } from './components/BrandLogo';
import { needsSetup } from '@/lib/setup';

export const dynamic = 'force-dynamic';

export default async function Home() {
  // Första start: saknas databas eller administratör – visa installationsguiden.
  if (await needsSetup()) redirect('/setup');
  // Inte inloggad: skicka till inloggningen.
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user?.email) redirect('/login');
  const ctx = await getContext();
  // Startsidan är arbetsytans Home (även för plattformsadmin som tillhör en arbetsyta).
  if (ctx.memberships.length === 1) redirect(`/t/${ctx.memberships[0].tenant.slug}/home`);
  if (ctx.isPlatformAdmin) redirect('/admin');
  return (
    <main className="login">
      <div className="ws" style={{ padding: 0, marginBottom: 22 }}><BrandLogo height={40} /></div>
      {ctx.memberships.length ? (
        <>
          <h1>Choose workspace</h1>
          <div className="navgroup" style={{ marginTop: 12 }}>
            {ctx.memberships.map((m) => <Link key={m.tenant_id} className="nav" href={`/t/${m.tenant.slug}/home`}>{m.tenant.name}</Link>)}
          </div>
        </>
      ) : (
        <>
          <h1>No access yet</h1>
          <p className="muted">{ctx.email} isn't connected to any workspace. Ask your administrator to invite you.</p>
        </>
      )}
      <form action={signOut} style={{ marginTop: 20 }}><button className="btn">Sign out</button></form>
    </main>
  );
}
