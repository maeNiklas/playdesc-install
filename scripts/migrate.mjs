// Kör databasmigreringar vid deploy. Hoppar över om ingen databas-URL finns (t.ex. lokalt).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const raw =
  process.env.POSTGRES_URL_NON_POOLING ?? process.env.POSTGRES_URL;
if (!raw) {
  console.log('[migrate] Ingen databas-URL (POSTGRES_URL_NON_POOLING) – hoppar över migreringar.');
  if (process.env.VERCEL) console.warn('[migrate] VARNING: databasen installeras inte. Koppla Supabase till projektet och deploya igen (se README).');
  process.exit(0);
}
const url = new URL(raw);
url.searchParams.delete('sslmode');
url.searchParams.delete('supa');
const isLocal = ['localhost', '127.0.0.1'].includes(url.hostname);
const client = new pg.Client({ connectionString: url.toString(), ssl: isLocal ? false : { rejectUnauthorized: false } });

const dir = join(process.cwd(), 'supabase', 'migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

await client.connect();
try {
  await client.query('create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  // Endast servern (service role) får läsa listan.
  await client.query('alter table public.schema_migrations enable row level security');
  const { rows } = await client.query('select name from public.schema_migrations');
  const done = new Set(rows.map((r) => r.name));
  for (const f of files) {
    if (done.has(f)) continue;
    console.log(`[migrate] Kör ${f}`);
    const sql = readFileSync(join(dir, f), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into public.schema_migrations (name) values ($1)', [f]);
      await client.query('commit');
    } catch (e) {
      await client.query('rollback');
      throw e;
    }
  }
  await bootstrapAdmin(client);
  console.log('[migrate] Klart.');
} finally {
  await client.end();
}

/**
 * Ny installation (en egen kopia för ett enda bolag): BOOTSTRAP_ADMIN_EMAIL (+ BOOTSTRAP_ADMIN_PASSWORD, BOOTSTRAP_COMPANY_NAME).
 * Skapar bolagets arbetsyta om ingen finns och gör e-posten till administratör för den – ingen kundadmin.
 * Ett befintligt kontos lösenord skrivs aldrig över.
 */
async function bootstrapAdmin(client) {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  if (!email) return;
  const { rows: tenants } = await client.query('select id from public.tenants order by created_at limit 2');
  let tenantId = tenants.length === 1 ? tenants[0].id : null;
  if (!tenants.length) {
    const name = (process.env.BOOTSTRAP_COMPANY_NAME ?? '').trim() || 'Vårt bolag';
    const slug = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).padEnd(2, '0');
    const { rows } = await client.query('insert into public.tenants (name, slug) values ($1, $2) returning id', [name, slug]);
    tenantId = rows[0].id;
    console.log(`[migrate] Arbetsyta skapad: ${name}`);
  }
  if (tenantId) {
    await client.query(
      "insert into public.memberships (tenant_id, email, role) values ($1, $2, 'superadmin') on conflict (tenant_id, email) do update set role = 'superadmin'",
      [tenantId, email]);
    console.log(`[migrate] Administratör: ${email}`);
  }
  await client.query('insert into public.platform_admins (email) values ($1) on conflict do nothing', [email]);
  if (!password) return;
  if (password.length < 8) { console.warn('[migrate] BOOTSTRAP_ADMIN_PASSWORD är kortare än 8 tecken – hoppar över.'); return; }
  try {
    const { rows } = await client.query('select id from auth.users where lower(email) = $1 limit 1', [email]);
    if (rows.length) { console.log('[migrate] Inloggningskontot finns redan – lösenordet ändras inte.'); return; }
    const { rows: fn } = await client.query("select n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname = 'crypt' limit 1");
    const schema = fn[0]?.nspname ?? 'extensions';
    await client.query(`
      with u as (
        insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
        values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', $1,
          ${schema}.crypt($2, ${schema}.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '')
        returning id
      )
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      select gen_random_uuid(), u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', $1::text, 'email_verified', true), 'email', now(), now(), now() from u`,
      [email, password]);
    console.log('[migrate] Inloggningskonto skapat.');
  } catch (e) {
    console.warn('[migrate] Kunde inte skapa inloggningskontot:', e.message);
  }
}
