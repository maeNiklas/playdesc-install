'use server';
import { parseSlackWebhook, SLACK_MODES, testSlack, type SlackMode } from '@/lib/slack';
import { createCallListLink, createNamedList, deleteNamedList, restoreHidden, revokeCallListLink } from '@/lib/call-list';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { aiClientFor, DEFAULT_MODELS } from '@/lib/ai';
import { crmClientFor, syncFromCrm, type SyncFrequency } from '@/lib/crm';
import { encrypt, hint } from '@/lib/crypto';
import { getIntegrationWithSecret, PROVIDERS, type Provider } from '@/lib/integrations';
import { createMcpToken, revokeMcpToken } from '@/lib/mcp/tokens';
import { createWebhook, deleteWebhook, rotateWebhook, updateWebhook } from '@/lib/webhooks';
import { getTenantContext } from '@/lib/auth';
import { HOLIDAYS } from '@/lib/holidays';
import { swedishDate } from '@/lib/work-hours';
import { cleanDays, cleanLanguage, cleanSteps } from '@/lib/email-prefs';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveLinkupAccount } from '@/lib/linkup';
import { clayFunctionId, connectClayApi, parseClayWebhook } from '@/lib/clay';
import { createApiKey, revokeApiKey } from '@/lib/api-keys';
import { parseIntake, parseMapping, saveIntake, type IntakeSettings } from '@/lib/intake';

async function guard(slug: string) {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) throw new Error('Only a superadmin can change settings.');
  return ctx;
}

export async function inviteMember(slug: string, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const full_name = String(formData.get('full_name') ?? '').trim() || null;
  const role = formData.get('role') === 'superadmin' ? 'superadmin' : 'user';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'Enter a valid email address.' };
  const { error } = await ctx.supabase.from('memberships').insert({ tenant_id: ctx.tenant.id, email, full_name, role });
  if (error) return { error: error.code === '23505' ? `${email} is already a member of ${ctx.tenant.name}.` : error.message };
  revalidatePath(`/t/${slug}/settings`);
  return { ok: `${email} was added. Set a password for them in the list so they can sign in.` };
}

export async function updateRole(slug: string, formData: FormData) {
  const ctx = await guard(slug);
  const id = String(formData.get('id'));
  const role = formData.get('role') === 'superadmin' ? 'superadmin' : 'user';
  if (role === 'user') {
    const { data } = await ctx.supabase.from('memberships').select('id').eq('tenant_id', ctx.tenant.id).eq('role', 'superadmin');
    if ((data ?? []).filter((m) => m.id !== id).length === 0) return;
  }
  await ctx.supabase.from('memberships').update({ role }).eq('id', id).eq('tenant_id', ctx.tenant.id);
  revalidatePath(`/t/${slug}/settings`);
}

export async function removeMember(slug: string, formData: FormData) {
  const ctx = await guard(slug);
  const id = String(formData.get('id'));
  const { data: all } = await ctx.supabase.from('memberships').select('id, role').eq('tenant_id', ctx.tenant.id);
  const target = (all ?? []).find((m) => m.id === id);
  if (!target) return;
  if (target.role === 'superadmin' && (all ?? []).filter((m) => m.role === 'superadmin').length <= 1) return;
  await ctx.supabase.from('memberships').delete().eq('id', id).eq('tenant_id', ctx.tenant.id);
  revalidatePath(`/t/${slug}/settings`);
}

export async function rotateKey(slug: string) {
  const ctx = await guard(slug);
  await createAdminClient().from('tenants').update({ ingest_key: randomBytes(24).toString('hex') }).eq('id', ctx.tenant.id);
  revalidatePath(`/t/${slug}/settings`);
}

export async function connectIntegration(slug: string, provider: Provider, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const meta = PROVIDERS[provider];
  if (!meta) return { error: 'Unknown integration.' };
  let secret = String(formData.get('secret') ?? '').trim();
  if (provider === 'clay' && !secret) {
    // Ändra bara funktions-ID:n: återanvänd den sparade API-nyckeln.
    const cur = await getIntegrationWithSecret(ctx.tenant.id, { provider: 'clay' });
    try { secret = JSON.parse(cur?.secret ?? '{}').apiKey ?? ''; } catch { secret = ''; }
  }
  if (provider === 'slack' && !secret) secret = (await getIntegrationWithSecret(ctx.tenant.id, { provider: 'slack' }))?.secret ?? '';
  const model = String(formData.get('model') ?? '').trim();
  if (secret.length < 10) return { error: 'Paste a valid key.' };
  const db = createAdminClient();

  if (meta.kind === 'crm') {
    const { data: other } = await db.from('tenant_integrations').select('provider').eq('tenant_id', ctx.tenant.id).eq('kind', 'crm').neq('provider', provider).maybeSingle();
    if (other) return { error: `Disconnect ${PROVIDERS[other.provider as Provider].label} first. One CRM at a time.` };
  }

  let config: Record<string, unknown> = {};
  let account = '';
  let stored = secret;
  let storedHint = hint(secret);
  try {
    if (meta.kind === 'notify') {
      // Slack: Incoming Webhook-URL + när signaler ska postas. Ett testmeddelande skickas till kanalen.
      const w = parseSlackWebhook(secret);
      if ('error' in w) return { error: w.error };
      const modeRaw = String(formData.get('mode') ?? 'sensitivity');
      const mode = (modeRaw in SLACK_MODES ? modeRaw : 'sensitivity') as SlackMode;
      const cur = (await db.from('tenant_integrations').select('config').eq('tenant_id', ctx.tenant.id).eq('provider', 'slack').maybeSingle()).data;
      const channel = String(formData.get('channel') ?? '').trim().replace(/^#?/, '#').slice(0, 80);
      if (!cur || (cur.config as any)?.url_hint !== w.url.slice(-8)) await testSlack(w.url, ctx.tenant.name);
      stored = w.url; storedHint = `…${w.url.slice(-6)}`;
      config = { mode, since: (cur?.config as any)?.since ?? new Date().toISOString(), channel: channel.length > 1 ? channel : null, url_hint: w.url.slice(-8) };
      account = `${channel.length > 1 ? channel : 'Slack channel'} · ${SLACK_MODES[mode]}`;
    } else if (meta.kind === 'enrich') {
      if (/^https?:\/\//i.test(secret)) {
        // Clay via tabell-webhook (+ valfri auth-token). Inget testanrop – det skulle skapa en rad i tabellen.
        const c = parseClayWebhook(secret, String(formData.get('token') ?? ''));
        if ('error' in c) return { error: c.error };
        stored = JSON.stringify({ url: c.url, token: c.token });
        storedHint = `…${c.url.slice(-6)}`;
        config = { mode: 'webhook' }; account = `Table webhook (${new URL(c.url).host})`;
      } else {
        // Clay Public API: testa nyckeln och hitta funktionen "Work Email".
        const key = secret.replace(/^bearer\s+/i, '').replace(/^["']|["']$/g, '').replace(/\s+/g, '');
        const fnRaw = String(formData.get('function_id') ?? '');
        const fn = clayFunctionId(fnRaw);
        if (fnRaw.trim() && !fn) return { error: 'The Work Email function ID should look like t_abc123 (from the function’s URL in Clay).' };
        const liRaw = String(formData.get('linkedin_function_id') ?? '');
        const li = clayFunctionId(liRaw);
        if (liRaw.trim() && !li) return { error: 'The LinkedIn function ID should look like t_abc123 (from the function’s URL in Clay).' };
        const peRaw = String(formData.get('people_function_id') ?? '');
        const pe = clayFunctionId(peRaw);
        if (peRaw.trim() && !pe) return { error: 'The people function ID should look like t_abc123 (from the function’s URL in Clay).' };
        const phRaw = String(formData.get('phone_function_id') ?? '');
        const ph = clayFunctionId(phRaw);
        if (phRaw.trim() && !ph) return { error: 'The phone function ID should look like t_abc123 (from the function’s URL in Clay).' };
        const c = await connectClayApi(key, { email: fn, linkedin: li, people: pe, phone: ph });
        if (!c.routine) {
          return { error: c.discovery
            ? 'The key works, but no “Work Email” function was found in your Clay workspace. Paste the function ID below.'
            : 'The key works, but this Clay workspace does not allow listing functions. Paste the ID of your “Work Email” function below (it starts with t_ and is in the function’s URL in Clay).' };
        }
        stored = JSON.stringify({ apiKey: key });
        config = { mode: 'api', routine: c.routine, linkedinRoutine: c.linkedinRoutine, peopleRoutine: c.peopleRoutine, phoneRoutine: c.phoneRoutine, routines: c.routines };
        account = `${c.account} · email: “${c.routine.name}” · LinkedIn: ${c.linkedinRoutine ? `“${c.linkedinRoutine.name}”` : 'no function set'}`;
      }
    } else if (meta.kind === 'crm') {
      const t = await crmClientFor(provider, secret, {}).test();
      config = t.config; account = t.account;
    } else if (meta.kind === 'data') {
      // LinkupAPI: koppla bara ETT LinkedIn-konto – det som anges, annars det med din e-post. Övriga konton sparas inte.
      const r = await resolveLinkupAccount(secret, String(formData.get('account_id') ?? ''), ctx.email);
      config = r.config; account = r.account;
    } else {
      const m = model || DEFAULT_MODELS[provider as 'openai' | 'anthropic'];
      const ai = aiClientFor(provider as 'openai' | 'anthropic', secret, m);
      await ai.complete('Reply only: ok', 5);
      const used = ai.usedModel?.() ?? m;
      config = { model: used }; account = used;
    }
  } catch (e: any) {
    return { error: `Could not connect to ${meta.label}: ${String(e?.message ?? e).slice(0, 200)}` };
  }

  // Ett angivet kreditsaldo för AI behålls när nyckeln byts.
  if (meta.kind === 'ai') {
    const prev = (await db.from('tenant_integrations').select('config').eq('tenant_id', ctx.tenant.id).eq('provider', provider).maybeSingle()).data?.config as any;
    if (prev?.creditBalanceUsd != null) config = { ...config, creditBalanceUsd: prev.creditBalanceUsd, creditSetAt: prev.creditSetAt };
  }
  const { error } = await db.from('tenant_integrations').upsert({
    tenant_id: ctx.tenant.id, provider, kind: meta.kind, secret_enc: encrypt(stored), secret_hint: storedHint,
    config: { ...config, account }, last_error: null, connected_by: ctx.email, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id,provider' });
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/settings`);
  return { ok: `${meta.label} is connected (${account}).` };
}

export async function disconnectIntegration(slug: string, provider: Provider) {
  const ctx = await guard(slug);
  await createAdminClient().from('tenant_integrations').delete().eq('tenant_id', ctx.tenant.id).eq('provider', provider);
  if (PROVIDERS[provider]?.kind === 'crm') {
    await createAdminClient().from('companies').update({ crm_id: null, crm_url: null }).eq('tenant_id', ctx.tenant.id);
    await createAdminClient().from('contacts').update({ crm_id: null }).eq('tenant_id', ctx.tenant.id);
  }
  revalidatePath(`/t/${slug}/settings`);
}

export async function syncCrmNow(slug: string) {
  const ctx = await guard(slug);
  try {
    const s = await syncFromCrm(ctx.tenant.id);
    revalidatePath(`/t/${slug}/settings`);
    revalidatePath(`/t/${slug}`);
    return { ok: `Synced: ${s.companies} companies, ${s.contacts} contacts, ${s.owners} companies with owners.` };
  } catch (e: any) {
    revalidatePath(`/t/${slug}/settings`);
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

/** Kreditsaldot hos OpenAI/Anthropic som användaren ser hos leverantören. Appen räknar ner från det med sin egen förbrukning. */
export async function setAiCredit(slug: string, provider: 'openai' | 'anthropic', _: unknown, fd: FormData) {
  const ctx = await guard(slug);
  if (provider !== 'openai' && provider !== 'anthropic') return { error: 'Unknown provider.' };
  const raw = String(fd.get('balance') ?? '').trim().replace(/[$\s]/g, '').replace(',', '.');
  const db = createAdminClient();
  const { data } = await db.from('tenant_integrations').select('config').eq('tenant_id', ctx.tenant.id).eq('provider', provider).maybeSingle();
  if (!data) return { error: 'Connect the AI first.' };
  const config: Record<string, unknown> = { ...((data.config as any) ?? {}) };
  if (!raw) { delete config.creditBalanceUsd; delete config.creditSetAt; }
  else {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return { error: 'Write the balance in US dollars, e.g. 25 or 12.50.' };
    config.creditBalanceUsd = Math.round(n * 100) / 100;
    config.creditSetAt = new Date().toISOString();
  }
  const { error } = await db.from('tenant_integrations').update({ config }).eq('tenant_id', ctx.tenant.id).eq('provider', provider);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/settings`);
  revalidatePath(`/t/${slug}/home`);
  return { ok: raw ? 'Saved. The balance now counts down as playdesc uses the AI.' : 'Balance removed.' };
}

/** Hur ofta CRM:et synkas automatiskt: en gång per dygn, en gång i veckan eller bara på begäran. */
export async function setCrmSyncFrequency(slug: string, frequency: SyncFrequency) {
  const ctx = await guard(slug);
  if (!['daily', 'weekly', 'manual'].includes(frequency)) return { error: 'Unknown frequency.' };
  const db = createAdminClient();
  const { data } = await db.from('tenant_integrations').select('provider, config').eq('tenant_id', ctx.tenant.id).eq('kind', 'crm').maybeSingle();
  if (!data) return { error: 'No CRM is connected.' };
  const { error } = await db.from('tenant_integrations').update({ config: { ...(data.config ?? {}), syncFrequency: frequency } })
    .eq('tenant_id', ctx.tenant.id).eq('provider', data.provider);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/settings`);
  return { ok: true as const };
}

/** Valet att radera bolag och kontakter i det kopplade CRM:et när de raderas i playdesc. */
export async function setCrmDeleteSync(slug: string, on: boolean) {
  const ctx = await guard(slug);
  const db = createAdminClient();
  const { data } = await db.from('tenant_integrations').select('provider, config').eq('tenant_id', ctx.tenant.id).eq('kind', 'crm').maybeSingle();
  if (!data) return { error: 'No CRM is connected.' };
  const { error } = await db.from('tenant_integrations').update({ config: { ...(data.config ?? {}), deleteInCrm: on } })
    .eq('tenant_id', ctx.tenant.id).eq('provider', data.provider);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true as const };
}

export async function createMcpLink(slug: string) {
  const ctx = await guard(slug);
  await createMcpToken(ctx.tenant.id, ctx.email);
  revalidatePath(`/t/${slug}/settings`);
}

export async function revokeMcpLink(slug: string) {
  const ctx = await guard(slug);
  await revokeMcpToken(ctx.tenant.id, ctx.email);
  revalidatePath(`/t/${slug}/settings`);
}

export async function setMemberPassword(slug: string, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const id = String(formData.get('id'));
  const password = String(formData.get('password') ?? '');
  if (password.length < 8) return { error: 'The password must be at least 8 characters.' };
  const { data: m } = await ctx.supabase.from('memberships').select('email').eq('id', id).eq('tenant_id', ctx.tenant.id).maybeSingle();
  if (!m) return { error: 'User not found.' };
  const auth = createAdminClient().auth.admin;
  const created = await auth.createUser({ email: m.email, password, email_confirm: true });
  if (!created.error) return { ok: `Password set for ${m.email}.` };
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await auth.listUsers({ page, perPage: 1000 });
    if (error) return { error: error.message };
    const u = data.users.find((x) => x.email?.toLowerCase() === m.email);
    if (u) {
      const { error: e } = await auth.updateUserById(u.id, { password, email_confirm: true });
      return e ? { error: e.message } : { ok: `Password set for ${m.email}.` };
    }
    if (data.users.length < 1000) break;
  }
  return { error: created.error.message };
}

export async function saveEmailDefaults(slug: string, _: unknown, fd: FormData) {
  const ctx = await guard(slug);
  const language = cleanLanguage(fd.get('language'));
  const steps = cleanSteps(fd.get('steps'));
  const days = cleanDays(fd.get('days'));
  if (!language || !steps || !days) return { error: 'Choose a language, number of emails and days between emails (1–30).' };
  const { error } = await createAdminClient().from('tenants').update({ email_language: language, email_sequence_steps: steps, email_days_between: days }).eq('id', ctx.tenant.id);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: `Saved. New emails are written in ${language}, ${steps} ${steps === 1 ? 'email' : 'emails'} per sequence, ${days} days apart, unless a person has their own setting.` };
}

export async function addEmailInstruction(slug: string, _: unknown, fd: FormData) {
  const ctx = await guard(slug);
  const instruction = String(fd.get('instruction') ?? '').trim().slice(0, 1000);
  if (!instruction) return { error: 'Write an instruction first.' };
  const { error } = await createAdminClient().from('email_instructions').insert({ tenant_id: ctx.tenant.id, instruction, created_by: ctx.email });
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: 'Added.' };
}

export async function removeEmailInstruction(slug: string, fd: FormData) {
  const ctx = await guard(slug);
  await createAdminClient().from('email_instructions').delete().eq('id', String(fd.get('id'))).eq('tenant_id', ctx.tenant.id);
  revalidatePath(`/t/${slug}`, 'layout');
}

export async function saveQualifiers(slug: string, _: unknown, fd: FormData) {
  const ctx = await guard(slug);
  const text = String(fd.get('qualifiers') ?? '').replace(/\u0000/g, '').trim().slice(0, 5000);
  const { error } = await createAdminClient().from('tenant_context').upsert(
    { tenant_id: ctx.tenant.id, qualifiers: text || null, qualifiers_updated_by: ctx.email, qualifiers_updated_at: new Date().toISOString() },
    { onConflict: 'tenant_id' },
  );
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: text ? 'Saved. New fit evaluations will score companies meeting these criteria higher – re-evaluate companies to update existing grades.' : 'Removed.' };
}

export async function saveDisqualifiers(slug: string, _: unknown, fd: FormData) {
  const ctx = await guard(slug);
  const text = String(fd.get('disqualifiers') ?? '').replace(/\u0000/g, '').trim().slice(0, 5000);
  const { error } = await createAdminClient().from('tenant_context').upsert(
    { tenant_id: ctx.tenant.id, disqualifiers: text || null, disqualifiers_updated_by: ctx.email, disqualifiers_updated_at: new Date().toISOString() },
    { onConflict: 'tenant_id' },
  );
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: text ? 'Saved. New fit evaluations will apply these criteria – re-evaluate companies to update existing grades.' : 'Removed.' };
}

export async function setReferenceCompany(slug: string, companyId: string, on: boolean, note?: string | null) {
  const ctx = await guard(slug);
  const patch = on
    ? { is_reference: true, reference_note: note?.trim().slice(0, 1000) || null, reference_marked_by: ctx.email, reference_marked_at: new Date().toISOString() }
    : { is_reference: false, reference_note: null, reference_marked_by: null, reference_marked_at: null };
  const { error } = await createAdminClient().from('companies').update(patch).eq('tenant_id', ctx.tenant.id).eq('id', companyId);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

export async function findCompaniesForReference(slug: string, q: string) {
  const ctx = await guard(slug);
  const s = q.trim().replace(/[%_,()]/g, '');
  if (s.length < 2) return [];
  const { data } = await createAdminClient().from('companies').select('id, name, domain, fit_score, fit_grade')
    .eq('tenant_id', ctx.tenant.id).eq('is_reference', false).or(`name.ilike.%${s}%,domain.ilike.%${s}%`).order('fit_score', { ascending: false, nullsFirst: false }).limit(15);
  return (data ?? []) as { id: string; name: string; domain: string | null; fit_score: number | null; fit_grade: string | null }[];
}

export async function saveSignalSensitivity(slug: string, level: number) {
  const ctx = await guard(slug);
  const { cleanSensitivity } = await import('@/lib/sensitivity');
  const v = cleanSensitivity(level);
  const { error } = await createAdminClient().from('tenants').update({ signal_sensitivity: v }).eq('id', ctx.tenant.id);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true, level: v };
}

export async function createWebhookAction(slug: string, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const name = String(formData.get('name') ?? '').trim();
  if (!name) return { error: 'Give the webhook a name, e.g. "Clay – funding signals".' };
  try {
    await createWebhook(ctx.tenant.id, ctx.email, {
      name, description: String(formData.get('description') ?? '').trim(),
      defaultType: String(formData.get('default_type') ?? ''), defaultRelevance: String(formData.get('default_relevance') ?? ''),
    });
  } catch (e: any) { return { error: String(e?.message ?? e) }; }
  revalidatePath(`/t/${slug}/settings`);
  return { ok: `Webhook "${name}" created – copy its URL below.` };
}

export async function setWebhookActive(slug: string, id: string, active: boolean) {
  const ctx = await guard(slug);
  await updateWebhook(ctx.tenant.id, id, { active });
  revalidatePath(`/t/${slug}/settings`);
}

export async function rotateWebhookUrl(slug: string, id: string) {
  const ctx = await guard(slug);
  await rotateWebhook(ctx.tenant.id, id);
  revalidatePath(`/t/${slug}/settings`);
}

export async function removeWebhook(slug: string, id: string) {
  const ctx = await guard(slug);
  await deleteWebhook(ctx.tenant.id, id);
  revalidatePath(`/t/${slug}/settings`);
}

/** Raderar ALLA signaler för kunden permanent (bolag, kontakter och inställningar finns kvar). Kräver att kundnamnet skrivs in. */
export async function deleteAllSignals(slug: string, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const typed = String(formData.get('confirm') ?? '').trim();
  if (typed.toLowerCase() !== ctx.tenant.name.trim().toLowerCase()) return { error: `Type the customer name "${ctx.tenant.name}" exactly to confirm.` };
  const { count, error } = await createAdminClient().from('events').delete({ count: 'exact' }).eq('tenant_id', ctx.tenant.id);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: `Deleted ${count ?? 0} signal${count === 1 ? '' : 's'} for ${ctx.tenant.name}.` };
}

/** Kopplar om LinkupAPI till rätt LinkedIn-konto med den sparade nyckeln (ingen ny nyckel behövs). */
export async function chooseLinkupAccount(slug: string, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const i = await getIntegrationWithSecret(ctx.tenant.id, { provider: 'linkupapi' });
  if (!i) return { error: 'LinkupAPI is not connected.' };
  try {
    const r = await resolveLinkupAccount(i.secret, String(formData.get('account_id') ?? ''), ctx.email);
    const { error } = await createAdminClient().from('tenant_integrations').update({
      config: { ...r.config, account: r.account }, last_error: null, updated_at: new Date().toISOString(),
    }).eq('tenant_id', ctx.tenant.id).eq('provider', 'linkupapi');
    if (error) return { error: error.message };
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: `Using ${r.account}.` };
  } catch (e: any) {
    return { error: String(e?.message ?? e).slice(0, 300) };
  }
}

export async function createApiKeyAction(slug: string, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const name = String(formData.get('name') ?? '').trim();
  if (!name) return { error: 'Name the key after the system that will use it, e.g. "Our CRM".' };
  try {
    const key = await createApiKey(ctx.tenant.id, name, ctx.email);
    revalidatePath(`/t/${slug}/settings`);
    return { ok: `Key for "${name}" created. Copy it now – it is only shown once.`, key };
  } catch (e: any) { return { error: String(e?.message ?? e) }; }
}

export async function revokeApiKeyAction(slug: string, id: string) {
  const ctx = await guard(slug);
  await revokeApiKey(ctx.tenant.id, id);
  revalidatePath(`/t/${slug}/settings`);
}

// ---------- Signal intake ----------

export async function saveIntakeSettings(slug: string, s: IntakeSettings) {
  const ctx = await guard(slug);
  try { await saveIntake(ctx.tenant.id, parseIntake(s)); } catch (e: any) { return { error: String(e?.message ?? e) }; }
  revalidatePath(`/t/${slug}/settings`);
  return { ok: true };
}

export async function saveWebhookMapping(slug: string, webhookId: string, mapping: unknown) {
  const ctx = await guard(slug);
  await updateWebhook(ctx.tenant.id, webhookId, { mapping: mapping ? parseMapping(mapping) : null });
  revalidatePath(`/t/${slug}/settings`);
  return { ok: true };
}

// ---------- Svartlista: personer som aldrig ska kontaktas ----------
export async function addDoNotContact(slug: string, _: unknown, formData: FormData) {
  const ctx = await guard(slug);
  const v = (k: string, max = 300) => String(formData.get(k) ?? '').trim().slice(0, max) || null;
  const first_name = v('first_name'), last_name = v('last_name'), company_name = v('company_name');
  const email = v('email')?.toLowerCase() ?? null;
  const linkedin_url = v('linkedin_url', 500);
  const reason = v('reason', 1000);
  if (!reason) return { error: 'Write why this person should not be contacted.' };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'That does not look like a valid email address.' };
  if (linkedin_url && !/linkedin\.com\/in\//i.test(linkedin_url)) return { error: 'The LinkedIn URL should look like linkedin.com/in/…' };
  if (!email && !linkedin_url && !(first_name && last_name)) return { error: 'Enter an email, a LinkedIn URL, or both first and last name.' };
  const { error } = await createAdminClient().from('do_not_contact').insert({
    tenant_id: ctx.tenant.id, first_name, last_name, company_name, email, linkedin_url, reason, created_by: ctx.email,
  });
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: `${[first_name, last_name].filter(Boolean).join(' ') || email || 'The person'} is now on the do-not-contact list.` };
}

export async function removeDoNotContact(slug: string, id: string) {
  const ctx = await guard(slug);
  await createAdminClient().from('do_not_contact').delete().eq('tenant_id', ctx.tenant.id).eq('id', id);
  revalidatePath(`/t/${slug}`, 'layout');
}

export async function createCallList(slug: string) {
  const ctx = await guard(slug);
  await createCallListLink(ctx.tenant.id);
  revalidatePath(`/t/${slug}/settings`);
}

export async function revokeCallList(slug: string) {
  const ctx = await guard(slug);
  await revokeCallListLink(ctx.tenant.id);
  revalidatePath(`/t/${slug}/settings`);
}

export async function restoreCallList(slug: string) {
  const ctx = await guard(slug);
  await restoreHidden(ctx.tenant.id);
  revalidatePath(`/t/${slug}/settings`);
}

export async function createNamedCallList(slug: string, formData: FormData) {
  const ctx = await guard(slug);
  await createNamedList(ctx.tenant.id, String(formData.get('name') ?? ''), ctx.email);
  revalidatePath(`/t/${slug}/settings`);
}

export async function deleteNamedCallList(slug: string, listId: string) {
  const ctx = await guard(slug);
  await deleteNamedList(ctx.tenant.id, listId);
  revalidatePath(`/t/${slug}/settings`);
}

/** Sparar utskicksreglerna (Settings → Sending): global paus, mejlens dagar/tider/gränser och LinkedIns. */
export async function saveSendingRules(slug: string, _prev: { ok?: string; error?: string } | null, fd: FormData): Promise<{ ok?: string; error?: string }> {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) return { error: 'Only admins can change the sending rules.' };
  const int = (k: string, lo: number, hi: number, d: number) => { const n = Math.round(Number(fd.get(k))); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const mins = (k: string, d: number) => { const m = String(fd.get(k) ?? '').match(/^(\d{1,2}):(\d{2})/); return m ? Math.min(1439, +m[1] * 60 + +m[2]) : d; };
  const days = (k: string) => [0, 1, 2, 3, 4, 5, 6].filter((d) => fd.get(`${k}_${d}`) === 'on');

  const eDays = days('email_day'), lDays = days('li_day');
  const eStart = mins('email_start', 510), eEnd = mins('email_end', 1020);
  const lStart = mins('li_start', 480), lEnd = mins('li_end', 990);
  if (!eDays.length) return { error: 'Choose at least one day when emails may be sent.' };
  if (!lDays.length) return { error: 'Choose at least one day when LinkedIn messages may be sent.' };
  if (eEnd <= eStart) return { error: 'The email sending window must end after it starts.' };
  if (lEnd <= lStart) return { error: 'The LinkedIn sending window must end after it starts.' };
  const minGap = int('li_min_gap', 1, 240, 8);
  const maxGap = Math.max(minGap, int('li_max_gap', 1, 480, 22));
  const now = new Date().toISOString();
  const db = createAdminClient();
  const [a, b] = await Promise.all([
    db.from('sending_settings').upsert({
      tenant_id: ctx.tenant.id, paused: fd.get('paused') === 'on',
      email_days: eDays, email_start: eStart, email_end: eEnd,
      email_daily_limit: int('email_daily_limit', 1, 500, 50), email_min_gap: int('email_min_gap', 0, 240, 0),
      queue_mode: fd.get('queue_mode') === 'separate' ? 'separate' : 'sequence', linkedin_after_days: int('linkedin_after_days', 0, 30, 2),
      channel_rules: String(fd.get('channel_rules') ?? '').trim().slice(0, 1500) || null,
      updated_by: ctx.email, updated_at: now,
    }, { onConflict: 'tenant_id' }),
    db.from('linkedin_settings').upsert({
      tenant_id: ctx.tenant.id, days: lDays, weekdays_only: lDays.join() === '1,2,3,4,5', window_start: lStart, window_end: lEnd,
      daily_limit: int('li_daily_limit', 1, 80, 30), min_gap: minGap, max_gap: maxGap,
      followups_in_window: fd.get('li_followups_in_window') === 'on', updated_by: ctx.email, updated_at: now,
    }, { onConflict: 'tenant_id' }),
  ]);
  if (a.error || b.error) return { error: (a.error ?? b.error)!.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: 'Sending rules saved – they apply from the next send.' };
}

/** Stoppdagar: egna dagar/perioder och valda helgdagar. Sparas direkt och gäller från nästa utskick. */
export async function addDayOff(slug: string, input: { from: string; to?: string; label?: string }): Promise<{ error?: string }> {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) return { error: 'Only admins can change the sending rules.' };
  const from = String(input.from ?? ''), to = String(input.to || from);
  const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  if (!valid(from) || !valid(to)) return { error: 'Choose a date.' };
  if (to < from) return { error: 'The last day must be on or after the first day.' };
  if (to < swedishDate()) return { error: 'That day has already passed.' };
  if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) return { error: 'A period can be at most one year.' };
  const { error } = await createAdminClient().from('sending_days_off').insert({ tenant_id: ctx.tenant.id, from_date: from, to_date: to, label: String(input.label ?? '').trim().slice(0, 80) || null, created_by: ctx.email });
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return {};
}
export async function removeDayOff(slug: string, id: string): Promise<{ error?: string }> {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) return { error: 'Only admins can change the sending rules.' };
  const { error } = await createAdminClient().from('sending_days_off').delete().eq('tenant_id', ctx.tenant.id).eq('id', id);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return {};
}
export async function setHolidaysOff(slug: string, keys: string[]): Promise<{ error?: string }> {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) return { error: 'Only admins can change the sending rules.' };
  const { error } = await createAdminClient().from('sending_settings').upsert({
    tenant_id: ctx.tenant.id, holidays_off: HOLIDAYS.map((h) => h.key).filter((k) => keys.includes(k)), updated_by: ctx.email, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' });
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return {};
}

/** Hämtar de modeller den kopplade nyckeln har tillgång till, direkt från OpenAI/Anthropic. Bara textmodeller som kan skriva svar. */
export async function listAiModels(slug: string, provider: 'openai' | 'anthropic'): Promise<{ models?: { id: string; created: number }[]; current?: string; error?: string }> {
  const ctx = await guard(slug);
  if (provider !== 'openai' && provider !== 'anthropic') return { error: 'Unknown provider.' };
  const row = await getIntegrationWithSecret(ctx.tenant.id, { provider });
  if (!row) return { error: 'Connect the AI first.' };
  try {
    const r = provider === 'openai'
      ? await fetch('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${row.secret}` }, cache: 'no-store' })
      : await fetch('https://api.anthropic.com/v1/models?limit=100', { headers: { 'x-api-key': row.secret, 'anthropic-version': '2023-06-01' }, cache: 'no-store' });
    if (!r.ok) return { error: `${provider === 'openai' ? 'OpenAI' : 'Anthropic'} answered ${r.status}: ${(await r.text()).slice(0, 200)}` };
    const d = await r.json();
    const all: { id: string; created: number }[] = (d.data ?? []).map((m: any) => ({
      id: String(m.id), created: Number(m.created ?? (m.created_at ? Date.parse(m.created_at) / 1000 : 0)),
    }));
    // OpenAI listar även bild-, ljud-, embeddings- och moderationsmodeller – visa bara de som kan skriva text.
    const skip = /embedding|whisper|tts|dall-e|image|audio|realtime|transcribe|moderation|search|computer-use|davinci|babbage|codex|instruct|sora|-diarize/i;
    const models = provider === 'openai' ? all.filter((m) => /^(gpt-|o\d|chatgpt-)/i.test(m.id) && !skip.test(m.id)) : all;
    models.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
    return { models, current: row.config.model || DEFAULT_MODELS[provider] };
  } catch (e: any) {
    return { error: String(e?.message ?? e).slice(0, 200) };
  }
}

/** Byter modell för den kopplade AI-nyckeln. Modellen testas med ett kort anrop innan den sparas. */
export async function setAiModel(slug: string, provider: 'openai' | 'anthropic', model: string): Promise<{ ok?: string; error?: string }> {
  const ctx = await guard(slug);
  if (provider !== 'openai' && provider !== 'anthropic') return { error: 'Unknown provider.' };
  const m = model.trim();
  if (!/^[\w.:\-\/]{2,100}$/.test(m)) return { error: 'Choose a model from the list.' };
  const row = await getIntegrationWithSecret(ctx.tenant.id, { provider });
  if (!row) return { error: 'Connect the AI first.' };
  try {
    const ai = aiClientFor(provider, row.secret, m);
    await ai.complete('Reply only: ok', 16);
    const used = ai.usedModel?.() ?? m;
    if (used !== m) return { error: `${m} could not be used with this key – kept ${row.config.model || DEFAULT_MODELS[provider]}.` };
  } catch (e: any) {
    return { error: `${m} did not answer: ${String(e?.message ?? e).slice(0, 200)}` };
  }
  const { error } = await createAdminClient().from('tenant_integrations')
    .update({ config: { ...row.config, model: m, account: m }, last_error: null, updated_at: new Date().toISOString() })
    .eq('tenant_id', ctx.tenant.id).eq('provider', provider);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/settings`);
  return { ok: `Now using ${m}.` };
}
