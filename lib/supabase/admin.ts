import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL } from '@/lib/env';

/** Service role-klient för intag (kringgår RLS). Används ENDAST på servern. */
export function createAdminClient() {
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SECRET_KEY;
  return createClient(SUPABASE_URL, key!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
