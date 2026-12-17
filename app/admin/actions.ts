'use server';

import { revalidatePath } from 'next/cache';
import { requirePlatformAdmin, slugify } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export async function createTenant(_: unknown, formData: FormData) {
  await requirePlatformAdmin();
  const name = String(formData.get('name') ?? '').trim();
  const slug = slugify(String(formData.get('slug') || name));
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const fullName = String(formData.get('full_name') ?? '').trim() || null;
  if (!name) return { error: 'Enter the customer name.' };
  if (slug.length < 2) return { error: 'The short name (URL) must be at least 2 characters.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'Enter a valid email for the superadmin.' };

  const db = createAdminClient();
  const { data: tenant, error } = await db.from('tenants').insert({ name, slug }).select('id').single();
  if (error) return { error: error.code === '23505' ? `The short name "${slug}" is already taken.` : error.message };
  const { error: mErr } = await db.from('memberships').insert({ tenant_id: tenant.id, email, full_name: fullName, role: 'superadmin' });
  if (mErr) {
    await db.from('tenants').delete().eq('id', tenant.id);
    return { error: mErr.message };
  }
  revalidatePath('/admin');
  return { ok: `${name} was created with ${email} as superadmin.` };
}

export async function deleteTenant(formData: FormData) {
  await requirePlatformAdmin();
  const id = String(formData.get('id'));
  const confirm = String(formData.get('confirm') ?? '').trim();
  const db = createAdminClient();
  const { data: t } = await db.from('tenants').select('slug').eq('id', id).maybeSingle();
  if (!t || confirm !== t.slug) return;
  await db.from('tenants').delete().eq('id', id);
  revalidatePath('/admin');
}
