'use server';

import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

export async function signInWithPassword(_: unknown, formData: FormData) {
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !password) return { error: 'Enter your email and password.' };

  const admin = createAdminClient();
  const [{ data: pa }, { data: m }] = await Promise.all([
    admin.from('platform_admins').select('email').eq('email', email).maybeSingle(),
    admin.from('memberships').select('id').eq('email', email).limit(1).maybeSingle(),
  ]);
  if (!pa && !m) return { error: 'Wrong email or password.' };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: /invalid/i.test(error.message) ? 'Wrong email or password.' : error.message };
  redirect('/');
}
