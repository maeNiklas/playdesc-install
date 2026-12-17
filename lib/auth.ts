import 'server-only';
import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import { createAdminClient } from './supabase/admin';
import { createClient } from './supabase/server';

export type Role = 'superadmin' | 'user';
export type TenantRef = { id: string; name: string; slug: string };
export type Membership = { tenant_id: string; role: Role; tenant: TenantRef };

/**
 * E-post för den inloggade användaren. getClaims verifierar sessionens JWT lokalt
 * (med projektets publika nyckel) och slipper då ett nätverksanrop till Supabase Auth.
 */
async function sessionEmail(supabase: Awaited<ReturnType<typeof createClient>>) {
  try {
    const { data } = await supabase.auth.getClaims();
    const email = (data?.claims as { email?: string } | undefined)?.email;
    if (email) return email.toLowerCase();
  } catch { /* faller tillbaka nedan */ }
  const { data: { user } } = await supabase.auth.getUser();
  return user?.email?.toLowerCase() ?? null;
}

/** Inloggad användare + vilka kunder hen tillhör. Skickar till /login om ingen session. Körs en gång per förfrågan. */
export const getContext = cache(async () => {
  const supabase = await createClient();
  const email = await sessionEmail(supabase);
  if (!email) redirect('/login');
  const admin = createAdminClient();
  const [{ data: pa }, { data: ms }] = await Promise.all([
    admin.from('platform_admins').select('email').eq('email', email).maybeSingle(),
    admin.from('memberships').select('role, tenant_id, tenants(id, name, slug)').eq('email', email),
  ]);
  const memberships: Membership[] = (ms ?? [])
    .filter((m: any) => m.tenants)
    .map((m: any) => ({ tenant_id: m.tenant_id, role: m.role, tenant: m.tenants }))
    .sort((a, b) => a.tenant.name.localeCompare(b.tenant.name, 'sv'));
  return { supabase, email, isPlatformAdmin: Boolean(pa), memberships };
});

/** Kontext för en kund. 404 om personen inte har åtkomst – avslöjar inte att kunden finns. */
export const getTenantContext = cache(async (slug: string) => {
  const ctx = await getContext();
  // Arbetsytan finns oftast redan bland medlemskapen – då behövs ingen extra fråga.
  let tenant: TenantRef | null = ctx.memberships.find((x) => x.tenant.slug === slug)?.tenant ?? null;
  if (!tenant) {
    const { data } = await createAdminClient().from('tenants').select('id, name, slug').eq('slug', slug).maybeSingle();
    tenant = (data as TenantRef | null) ?? null;
  }
  if (!tenant) notFound();
  const m = ctx.memberships.find((x) => x.tenant_id === tenant!.id);
  if (!m && !ctx.isPlatformAdmin) notFound();
  const role: Role = ctx.isPlatformAdmin ? 'superadmin' : m!.role;
  return { ...ctx, tenant, role, canManage: role === 'superadmin' };
});

export async function requirePlatformAdmin() {
  const ctx = await getContext();
  if (!ctx.isPlatformAdmin) notFound();
  return ctx;
}

export function slugify(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}
