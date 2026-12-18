'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { cleanLanguage, cleanSteps } from '@/lib/email-prefs';
import { headers } from 'next/headers';
import { checkClayLookup, checkClayPeople, requestFromClay, requestPeopleFromClay, type LookupKind } from '@/lib/clay';
import { siteOrigin } from '@/lib/env';

/** Sätter (eller nollställer med null) mejlspråk och antal mejl för en kontakt. */
export async function saveContactEmailPrefs(slug: string, contactId: string, language: string | null, steps: number | null) {
  const ctx = await getTenantContext(slug);
  const patch = {
    email_language: language === null ? null : cleanLanguage(language),
    email_sequence_steps: steps === null ? null : cleanSteps(steps),
  };
  const { error } = await ctx.supabase.from('contacts').update(patch).eq('id', contactId).eq('tenant_id', ctx.tenant.id);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

/** Lägger till eller ändrar en kontakts e-postadress (tom sträng tar bort den). */
export async function saveContactEmail(slug: string, contactId: string, email: string) {
  const ctx = await getTenantContext(slug);
  const value = email.trim().toLowerCase();
  if (value && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return { error: 'That does not look like a valid email address.' };
  const { data, error } = await ctx.supabase.from('contacts').update({ email: value || null })
    .eq('id', contactId).eq('tenant_id', ctx.tenant.id).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Contact not found.' };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true, email: value || null };
}

/** Lägger till eller ändrar en kontakts LinkedIn-adress för hand (tom sträng tar bort den). */
export async function saveContactLinkedIn(slug: string, contactId: string, url: string) {
  const ctx = await getTenantContext(slug);
  let value = url.trim();
  if (value) {
    if (!/^https?:\/\//i.test(value)) value = `https://${value.replace(/^\/+/, '')}`;
    let u: URL;
    try { u = new URL(value); } catch { return { error: 'That does not look like a valid LinkedIn address.' }; }
    if (!/(^|\.)linkedin\.com$/i.test(u.hostname) || !/^\/(in|pub|sales\/lead|sales\/people)\//i.test(u.pathname)) {
      return { error: 'Use a LinkedIn profile address, e.g. https://www.linkedin.com/in/name' };
    }
    value = `https://www.linkedin.com${u.pathname.replace(/\/+$/, '')}`;
  }
  const { data, error } = await ctx.supabase.from('contacts').update({ linkedin_url: value || null })
    .eq('id', contactId).eq('tenant_id', ctx.tenant.id).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Contact not found.' };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true, url: value || null };
}

/** Ber Clay hitta e-post eller LinkedIn-URL för personen. Svaret kommer direkt eller hämtas med checkWithClay. */
export async function findWithClay(slug: string, contactId: string, kind: LookupKind) {
  const ctx = await getTenantContext(slug);
  const h = await headers();
  const origin = siteOrigin(`https://${h.get('x-forwarded-host') ?? h.get('host')}`);
  const r = await requestFromClay(ctx.tenant.id, contactId, (kind === 'linkedin' || kind === 'phone' ? kind : 'email'), origin, ctx.email);
  if ('error' in r) return { error: r.error as string };
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true, status: r.status ?? 'pending', value: r.value ?? null };
}

/** Kollar om Clay är klart med en pågående sökning. */
export async function checkWithClay(slug: string, contactId: string, kind: LookupKind) {
  const ctx = await getTenantContext(slug);
  const r = await checkClayLookup(ctx.tenant.id, contactId, (kind === 'linkedin' || kind === 'phone' ? kind : 'email'));
  if (r.status !== 'pending') revalidatePath(`/t/${slug}`, 'layout');
  return { status: r.status, value: r.value ?? null };
}

/** Ber Clay hitta personer på ett företag och lägger in dem som kontakter. */
export async function findPeopleWithClay(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  const r = await requestPeopleFromClay(ctx.tenant.id, companyId, ctx.email);
  if ('error' in r && r.error && !('status' in r)) return { error: r.error as string };
  revalidatePath(`/t/${slug}`, 'layout');
  const res = r as { status: string; found: number; added: number; error?: string };
  return { ok: true, status: res.status, found: res.found, added: res.added, error: res.error };
}

/** Kollar om Clay är klart med en personsökning. */
export async function checkPeopleWithClay(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  const r = await checkClayPeople(ctx.tenant.id, companyId);
  if (r.status !== 'pending') revalidatePath(`/t/${slug}`, 'layout');
  return { status: r.status, found: r.found, added: r.added };
}
