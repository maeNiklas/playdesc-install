import 'server-only';
import { createAdminClient } from './supabase/admin';
import { appOrigin, isConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from './env';

/** Senaste migreringen i supabase/migrations. Uppdatera när en ny migrering läggs till. */
export const LATEST_MIGRATION = '0059_linkedin_connections.sql';

export type CheckState = 'ok' | 'missing' | 'warn' | 'optional';
export type Check = { id: string; title: string; state: CheckState; detail: string; help?: string[] };
export type SetupReport = {
  required: Check[];
  recommended: Check[];
  optional: Check[];
  complete: boolean;
  origin: string;
  tenantSlug: string | null;
};

const has = (name: string) => Boolean(process.env[name]?.trim());

/** Snabb kontroll för startsidan: saknas något som gör att ingen kan logga in? Visar aldrig några värden. */
export async function needsSetup(): Promise<boolean> {
  if (!isConfigured || !serviceKey()) return true;
  try {
    const { count, error } = await createAdminClient().from('memberships').select('id', { count: 'exact', head: true }).eq('role', 'superadmin');
    return Boolean(error) || !count;
  } catch {
    return true;
  }
}

function serviceKey() {
  return process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? '';
}

/** Hela installationskontrollen för /setup. Returnerar bara status, aldrig nycklar eller lösenord. */
export async function setupReport(): Promise<SetupReport> {
  const origin = appOrigin();
  const required: Check[] = [];
  const recommended: Check[] = [];
  const optional: Check[] = [];
  let tenantSlug: string | null = null;

  // 1. Supabase-kopplingen
  required.push({
    id: 'supabase',
    title: 'Supabase connected',
    state: isConfigured ? 'ok' : 'missing',
    detail: isConfigured
      ? 'NEXT_PUBLIC_SUPABASE_URL and the public (anon) key are set.'
      : 'NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are missing.',
    help: isConfigured ? undefined : [
      'In Vercel: open your project → Storage → Connect Database → Supabase (or Create → Supabase).',
      'Or set the variables by hand: Supabase → Project Settings → API → Project URL and anon/publishable key.',
      'Then redeploy: Vercel → Deployments → ⋯ → Redeploy.',
    ],
  });

  const key = serviceKey();
  required.push({
    id: 'service',
    title: 'Server key (service role)',
    state: key ? 'ok' : 'missing',
    detail: key ? 'SUPABASE_SERVICE_ROLE_KEY is set.' : 'SUPABASE_SERVICE_ROLE_KEY is missing. The app cannot read the database without it.',
    help: key ? undefined : ['Supabase → Project Settings → API keys → service_role (secret). Add it in Vercel as SUPABASE_SERVICE_ROLE_KEY and redeploy.'],
  });

  // 2. Databasen
  let dbOk = false;
  if (isConfigured && key) {
    try {
      const db = createAdminClient();
      const { data, error } = await db.from('schema_migrations').select('name').order('name', { ascending: false }).limit(1);
      if (error) throw error;
      const latest = data?.[0]?.name ?? null;
      dbOk = latest === LATEST_MIGRATION;
      required.push({
        id: 'database',
        title: 'Database installed',
        state: dbOk ? 'ok' : 'missing',
        detail: dbOk ? `All migrations have run (latest: ${latest}).` : `Migrations are not complete (latest: ${latest ?? 'none'}, expected ${LATEST_MIGRATION}).`,
        help: dbOk ? undefined : [
          'The database is installed automatically on every deploy. It needs POSTGRES_URL_NON_POOLING (set by the Vercel Supabase integration).',
          'Redeploy in Vercel and read the build log lines that start with [migrate].',
        ],
      });
    } catch {
      required.push({
        id: 'database',
        title: 'Database installed',
        state: 'missing',
        detail: 'The database tables were not found.',
        help: [
          'Check that POSTGRES_URL_NON_POOLING is set in Vercel (the Supabase integration sets it). Without it the build skips the installation.',
          'Redeploy in Vercel and read the build log lines that start with [migrate].',
        ],
      });
    }
  } else {
    required.push({ id: 'database', title: 'Database installed', state: 'missing', detail: 'Connect Supabase first.' });
  }

  // 3. Hemligheter som appen själv behöver
  const enc = process.env.ENCRYPTION_KEY ?? '';
  required.push({
    id: 'encryption',
    title: 'Encryption key',
    state: enc.length >= 32 ? 'ok' : enc ? 'warn' : 'missing',
    detail: enc.length >= 32 ? 'ENCRYPTION_KEY is set.' : enc ? 'ENCRYPTION_KEY is shorter than 32 characters. Use a long random value.' : 'ENCRYPTION_KEY is missing. It protects the API keys you save in the app.',
    help: enc.length >= 32 ? undefined : ['Generate a random value, e.g. at https://generate-secret.vercel.app/32, and add it in Vercel as ENCRYPTION_KEY. Never change it afterwards – saved keys would stop working.'],
  });
  required.push({
    id: 'cron',
    title: 'Scheduled jobs secret',
    state: has('CRON_SECRET') ? 'ok' : 'missing',
    detail: has('CRON_SECRET') ? 'CRON_SECRET is set.' : 'CRON_SECRET is missing. Scheduled jobs (CRM sync, sending, Slack) will not run.',
    help: has('CRON_SECRET') ? undefined : ['Generate another random value and add it in Vercel as CRON_SECRET.'],
  });

  // 4. Administratör och arbetsyta
  const adminEmail = (process.env.BOOTSTRAP_ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (dbOk) {
    const db = createAdminClient();
    const [{ data: tenants }, { data: admins }] = await Promise.all([
      db.from('tenants').select('slug').order('created_at').limit(1),
      db.from('memberships').select('email').eq('role', 'superadmin').limit(5),
    ]);
    tenantSlug = tenants?.[0]?.slug ?? null;
    const adminOk = Boolean(tenantSlug && admins?.length);
    required.push({
      id: 'admin',
      title: 'Workspace and administrator',
      state: adminOk ? 'ok' : 'missing',
      detail: adminOk ? 'A workspace and at least one administrator exist.' : 'No administrator yet.',
      help: adminOk ? undefined : [
        'Add BOOTSTRAP_ADMIN_EMAIL (your email) and BOOTSTRAP_COMPANY_NAME in Vercel, then redeploy. The build creates the workspace and makes you administrator.',
      ],
    });

    // Finns ett inloggningskonto för administratören?
    if (adminOk && adminEmail) {
      let hasLogin = false;
      try {
        for (let page = 1; page <= 5 && !hasLogin; page++) {
          const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
          hasLogin = (data?.users ?? []).some((u) => u.email?.toLowerCase() === adminEmail);
          if ((data?.users ?? []).length < 200) break;
        }
      } catch { /* okänt – visas som varning */ }
      recommended.push({
        id: 'login',
        title: 'Administrator can sign in',
        state: hasLogin ? 'ok' : 'warn',
        detail: hasLogin
          ? 'A sign-in account exists for the administrator email.'
          : 'No password account exists yet for the administrator email.',
        help: hasLogin ? undefined : [
          'Either set BOOTSTRAP_ADMIN_PASSWORD (at least 8 characters) in Vercel and redeploy,',
          'or create the user in Supabase → Authentication → Users → Add user (tick “Auto confirm”),',
          'or sign in with Google/Microsoft if you have enabled them below.',
        ],
      });
    }
  }

  // 5. Rekommenderat
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  recommended.push({
    id: 'site',
    title: 'Sign-in addresses in Supabase',
    state: siteUrl ? 'ok' : 'warn',
    detail: siteUrl
      ? `NEXT_PUBLIC_SITE_URL is ${siteUrl}. Make sure Supabase uses the same address (see below).`
      : `NEXT_PUBLIC_SITE_URL is not set. The app uses ${origin}. Set it if you add your own domain.`,
    help: [
      `Supabase → Authentication → URL Configuration → Site URL: ${origin}`,
      `Redirect URLs → Add URL: ${origin}/auth/callback`,
      'This is needed for Google/Microsoft sign-in and for password reset links.',
    ],
  });
  if (has('BOOTSTRAP_ADMIN_PASSWORD')) {
    recommended.push({
      id: 'bootstrap-password',
      title: 'Remove the start password',
      state: 'warn',
      detail: 'BOOTSTRAP_ADMIN_PASSWORD is still set in Vercel. It is only needed for the first installation.',
      help: ['After you have signed in once: Vercel → Settings → Environment Variables → delete BOOTSTRAP_ADMIN_PASSWORD.'],
    });
  }
  recommended.push({
    id: 'privacy',
    title: 'Privacy policy owner',
    state: has('PRIVACY_CONTROLLER_NAME') && has('PRIVACY_CONTROLLER_EMAIL') ? 'ok' : 'warn',
    detail: has('PRIVACY_CONTROLLER_NAME') ? 'Your company is named in the privacy policy.' : 'The privacy policy (/privacy) shows placeholders.',
    help: has('PRIVACY_CONTROLLER_NAME') && has('PRIVACY_CONTROLLER_EMAIL') ? undefined : ['Set PRIVACY_CONTROLLER_NAME and PRIVACY_CONTROLLER_EMAIL (and optionally ORG_NO, ADDRESS, PHONE) in Vercel.'],
  });

  // 6. Valfritt
  const providers = await authProviders();
  optional.push({
    id: 'ai',
    title: 'AI (Anthropic)',
    state: has('ANTHROPIC_API_KEY') ? 'ok' : 'optional',
    detail: has('ANTHROPIC_API_KEY') ? 'ANTHROPIC_API_KEY is set for all workspaces.' : 'Not set. You can also add an AI key per workspace in Settings → Integrations.',
  });
  optional.push({
    id: 'google-mail',
    title: 'Send email from Gmail',
    state: has('GOOGLE_OAUTH_CLIENT_ID') && has('GOOGLE_OAUTH_CLIENT_SECRET') ? 'ok' : 'optional',
    detail: 'GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET.',
    help: [`Google Cloud → APIs & Services → Credentials → OAuth client (Web). Redirect URI: ${origin}/api/mailbox/google/callback`],
  });
  optional.push({
    id: 'ms-mail',
    title: 'Send email from Microsoft 365',
    state: has('MICROSOFT_OAUTH_CLIENT_ID') && has('MICROSOFT_OAUTH_CLIENT_SECRET') ? 'ok' : 'optional',
    detail: 'MICROSOFT_OAUTH_CLIENT_ID and MICROSOFT_OAUTH_CLIENT_SECRET.',
    help: [`Azure → App registrations → New (multitenant). Web redirect URI: ${origin}/api/mailbox/microsoft/callback`],
  });
  optional.push({
    id: 'oauth-login',
    title: 'Sign in with Google / Microsoft',
    state: providers.google || providers.azure ? 'ok' : 'optional',
    detail: providers.known
      ? `Enabled in Supabase: ${[providers.google && 'Google', providers.azure && 'Microsoft'].filter(Boolean).join(', ') || 'none'}.`
      : 'Configured in Supabase → Authentication → Sign In / Providers.',
    help: [`Callback URL to give Google/Microsoft: ${SUPABASE_URL || 'https://<your-project>.supabase.co'}/auth/v1/callback`],
  });
  optional.push({
    id: 'schedule',
    title: 'Run jobs more often than daily',
    state: process.env.CRON_SCHEDULE === 'frequent' ? 'ok' : 'optional',
    detail: process.env.CRON_SCHEDULE === 'frequent'
      ? 'CRON_SCHEDULE=frequent.'
      : 'On Vercel’s free plan the jobs run once a day.',
    help: ['Free: use the GitHub Actions file .github/workflows/cron.yml (see README).', 'Vercel Pro: replace vercel.json with vercel.pro.json.', 'Then set CRON_SCHEDULE=frequent.'],
  });

  const complete = required.every((c) => c.state === 'ok');
  return { required, recommended, optional, complete, origin, tenantSlug };
}

/** Vilka inloggningsleverantörer som är påslagna i Supabase (publik inställning, kräver bara den publika nyckeln). */
async function authProviders(): Promise<{ known: boolean; google: boolean; azure: boolean }> {
  if (!isConfigured) return { known: false, google: false, azure: false };
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY }, cache: 'no-store', signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    return { known: true, google: Boolean(j?.external?.google), azure: Boolean(j?.external?.azure) };
  } catch {
    return { known: false, google: false, azure: false };
  }
}
