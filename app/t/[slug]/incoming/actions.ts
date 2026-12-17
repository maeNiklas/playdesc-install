'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { ingestEvent, matchCompany, matchContact } from '@/lib/ingest';
import { getIntake, readDetails } from '@/lib/intake';
import { exactLike } from '@/lib/matching';
import { normalizeDomain } from '@/lib/normalize';
import { baseScore, EVENT_TYPES, type EventType } from '@/lib/scoring';
import { createAdminClient } from '@/lib/supabase/admin';

export type CompanyPick = { id: string } | { name: string; domain?: string | null };
export type PersonPick = null | { id: string } | { full_name: string; email?: string | null; linkedin_url?: string | null; title?: string | null };
export type Correction = {
  about: 'company' | 'contact';
  company: CompanyPick;
  person: PersonPick;
  title: string; type: string; date: string; summary: string | null;
  deleteOldCompany?: boolean;
};

const err = (e: unknown) => ({ error: String((e as any)?.message ?? e).slice(0, 300) });
const iso = (d: string) => { const t = new Date(d); return isNaN(t.getTime()) ? null : t.toISOString(); };
const cleanType = (t: string): EventType => ((EVENT_TYPES as readonly string[]).includes(t) ? (t as EventType) : 'other');

export async function searchCompanies(slug: string, q: string) {
  const ctx = await getTenantContext(slug);
  const s = q.trim();
  if (s.length < 2) return [];
  const like = `%${exactLike(s)}%`;
  const { data } = await createAdminClient().from('companies').select('id, name, domain').eq('tenant_id', ctx.tenant.id)
    .or(`name.ilike.${like.replace(/[,()]/g, ' ')},domain.ilike.${like.replace(/[,()]/g, ' ')}`).order('name').limit(12);
  return (data ?? []) as { id: string; name: string; domain: string | null }[];
}

export async function companyContacts(slug: string, companyId: string) {
  const ctx = await getTenantContext(slug);
  const { data } = await createAdminClient().from('contacts').select('id, full_name, title, email').eq('tenant_id', ctx.tenant.id).eq('company_id', companyId).order('full_name').limit(200);
  return (data ?? []) as { id: string; full_name: string; title: string | null; email: string | null }[];
}

/** Godkänner signaler i granskningsflödet ("ser rätt ut"). */
export async function approveSignals(slug: string, ids: string[]) {
  const ctx = await getTenantContext(slug);
  if (!ids.length) return { ok: true };
  const { error } = await createAdminClient().from('events').update({ review_status: 'ok', reviewed_by: ctx.email, reviewed_at: new Date().toISOString() })
    .eq('tenant_id', ctx.tenant.id).in('id', ids.slice(0, 500));
  if (error) return err(error);
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

export async function deleteSignal(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  const { error } = await createAdminClient().from('events').delete().eq('tenant_id', ctx.tenant.id).eq('id', id);
  if (error) return err(error);
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

async function resolvePicks(tenantId: string, c: Correction) {
  const db = createAdminClient();
  const rules = (await getIntake(tenantId)).match;
  let companyId: string;
  if ('id' in c.company) {
    const { data } = await db.from('companies').select('id').eq('tenant_id', tenantId).eq('id', c.company.id).maybeSingle();
    if (!data) throw new Error('Company not found.');
    companyId = data.id;
  } else {
    const name = c.company.name.trim();
    if (!name) throw new Error('Company name is required.');
    companyId = (await matchCompany(db, tenantId, { name, domain: normalizeDomain(c.company.domain) ?? undefined } as any, rules)).id;
  }
  let contactId: string | null = null;
  if (c.person && 'id' in c.person) {
    const { data } = await db.from('contacts').select('id, company_id').eq('tenant_id', tenantId).eq('id', c.person.id).maybeSingle();
    if (!data) throw new Error('Person not found.');
    // Personen följer med till det valda bolaget.
    if (data.company_id !== companyId) await db.from('contacts').update({ company_id: companyId }).eq('id', data.id);
    contactId = data.id;
  } else if (c.person) {
    const name = c.person.full_name.trim();
    if (!name) throw new Error('Person name is required.');
    contactId = (await matchContact(db, tenantId, companyId, {
      full_name: name, email: c.person.email?.trim() || undefined, linkedin_url: c.person.linkedin_url?.trim() || undefined, title: c.person.title?.trim() || undefined,
    }, rules)).id;
  }
  return { companyId, contactId };
}

/** Rättar en inkommen signal: bolag, person, vad den gäller, datum, typ, rubrik och text. */
export async function correctSignal(slug: string, id: string, c: Correction) {
  const ctx = await getTenantContext(slug);
  const db = createAdminClient();
  try {
    const { data: ev } = await db.from('events').select('id, company_id, contact_id, source, match').eq('tenant_id', ctx.tenant.id).eq('id', id).maybeSingle();
    if (!ev) return { error: 'Signal not found.' };
    if (!c.title.trim()) return { error: 'Title is required.' };
    const when = iso(c.date);
    if (!when) return { error: 'Invalid date.' };
    const { companyId, contactId } = await resolvePicks(ctx.tenant.id, c);
    const type = cleanType(c.type);
    const prev = (ev.match ?? {}) as Record<string, unknown>;
    const { error } = await db.from('events').update({
      company_id: companyId, contact_id: contactId, subject: c.about === 'contact' && contactId ? 'contact' : 'company',
      title: c.title.trim().slice(0, 500), type, base_score: baseScore(type, ev.source), occurred_at: when, summary: c.summary?.trim() || null,
      match: { ...prev, company: companyId === ev.company_id ? prev.company ?? 'manual' : 'manual', contact: contactId === ev.contact_id ? prev.contact ?? null : contactId ? 'manual' : null, corrected_by: ctx.email },
      review_status: 'ok', reviewed_by: ctx.email, reviewed_at: new Date().toISOString(),
    }).eq('id', id);
    if (error) return err(error);
    // Bolaget som signalen felaktigt skapade tas bort om inget annat finns kvar på det.
    if (c.deleteOldCompany && ev.company_id !== companyId && prev.company === 'new') {
      const { count } = await db.from('events').select('id', { count: 'exact', head: true }).eq('company_id', ev.company_id);
      if (!count) await db.from('companies').delete().eq('tenant_id', ctx.tenant.id).eq('id', ev.company_id);
    }
  } catch (e) { return err(e); }
  revalidatePath(`/t/${slug}`, 'layout');
  return { ok: true };
}

const SOURCE_FOR: Record<string, 'api' | 'clay' | 'ai_research'> = { webhook: 'api', api: 'api', clay: 'clay', mcp: 'ai_research' };

/** Importerar ett avvisat anrop efter att användaren rättat fälten. */
export async function fixRejected(slug: string, logId: number, c: Correction) {
  const ctx = await getTenantContext(slug);
  const db = createAdminClient();
  try {
    const { data: log } = await db.from('signal_log').select('id, channel, channel_ref, payload').eq('tenant_id', ctx.tenant.id).eq('id', logId).maybeSingle();
    if (!log) return { error: 'Log entry not found.' };
    if (!c.title.trim()) return { error: 'Title is required.' };
    const when = iso(c.date);
    if (!when) return { error: 'Invalid date.' };
    const { companyId, contactId } = await resolvePicks(ctx.tenant.id, c);
    const { data: co } = await db.from('companies').select('name, domain').eq('id', companyId).single();
    const source = SOURCE_FOR[log.channel] ?? 'api';
    const res = await ingestEvent(db, ctx.tenant.id, {
      company: { name: co!.name, domain: co!.domain ?? undefined } as any,
      event: { type: cleanType(c.type), title: c.title.trim().slice(0, 500), summary: c.summary?.trim() || undefined, occurred_at: when, source },
      source, raw: { via: log.channel, fixed_from_log: log.id, by: ctx.email, payload: log.payload },
      about: c.about, details: readDetails(log.payload),
    } as any);
    if (res.status === 'error') return { error: res.error };
    if (res.event_id) {
      await db.from('events').update({ contact_id: contactId, subject: c.about === 'contact' && contactId ? 'contact' : 'company', match: { company: 'manual', contact: contactId ? 'manual' : null, corrected_by: ctx.email },
        review_status: 'ok', reviewed_by: ctx.email, reviewed_at: new Date().toISOString() }).eq('id', res.event_id);
    }
    await db.from('signal_log').update({ status: res.status === 'duplicate' ? 'duplicate' : 'created', event_id: res.event_id ?? null, company_id: companyId,
      company_name: co!.name, title: c.title.trim().slice(0, 500), resolved_by: ctx.email, resolved_at: new Date().toISOString() }).eq('id', log.id);
    revalidatePath(`/t/${slug}`, 'layout');
    return { ok: true, duplicate: res.status === 'duplicate' };
  } catch (e) { return err(e); }
}

export async function dismissRejected(slug: string, logId: number) {
  const ctx = await getTenantContext(slug);
  await createAdminClient().from('signal_log').update({ resolved_by: ctx.email, resolved_at: new Date().toISOString() }).eq('tenant_id', ctx.tenant.id).eq('id', logId);
  revalidatePath(`/t/${slug}/incoming`);
  return { ok: true };
}
