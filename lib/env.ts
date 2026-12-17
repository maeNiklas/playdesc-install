// Supabase-nycklar. Fungerar både med manuellt satta variabler och med Vercels Supabase-integration,
// som sätter NEXT_PUBLIC_SUPABASE_URL och NEXT_PUBLIC_SUPABASE_ANON_KEY (eller PUBLISHABLE_KEY).
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
export const isConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/**
 * Appens publika adress när ingen förfrågan finns (bakgrundsjobb, larm):
 * NEXT_PUBLIC_SITE_URL om satt, annars Vercels produktionsdomän, annars localhost.
 */
export function appOrigin() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return 'http://localhost:3000';
}

/** Bas-URL för länkar: NEXT_PUBLIC_SITE_URL om satt, annars produktionsdomänen i produktion, annars aktuell host (preview/lokalt). */
export function siteOrigin(currentOrigin: string) {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, '');
  if (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return currentOrigin;
}
