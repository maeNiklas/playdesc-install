'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getTenantContext } from '@/lib/auth';
import { blockMatcher, listBlocklist } from '@/lib/blocklist';
import { MAX_DAILY_LIMIT, renderTemplate } from '@/lib/linkedin-queue';
import { createAdminClient } from '@/lib/supabase/admin';
import { cancelLinkedInOutreach, checkLinkedInOutreach } from '../linkedin-actions';

const back = (path: string, key: 'ok' | 'err', msg: string) => redirect(`${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(msg)}`);

/** Formulärvarianter (returnerar inget) av utskicksåtgärderna, för listan i LinkedIn-kanalen. */
export async function cancelOutreachForm(slug: string, id: string) {
  await cancelLinkedInOutreach(slug, id);
}
export async function checkOutreachForm(slug: string, id: string) {
  await checkLinkedInOutreach(slug, id);
}

/* ---------- Mallar ---------- */

export async function saveTemplate(slug: string, id: string | null, fd: FormData) {
  const ctx = await getTenantContext(slug);
  const path = `/t/${slug}/linkedin/templates`;
  const name = String(fd.get('name') ?? '').trim().slice(0, 120);
  const message = String(fd.get('message') ?? '').trim();
  const note = String(fd.get('note') ?? '').trim();
  if (!name || !message) back(path, 'err', 'Give the template a name and a message.');
  if (message.length > 8000) back(path, 'err', 'The message is too long (max 8,000 characters).');
  if (note.length > 300) back(path, 'err', 'The connection note can be at most 300 characters (LinkedIn’s limit).');
  const db = createAdminClient();
  const row = { name, message, note: note || null, updated_at: new Date().toISOString() };
  const { error } = id
    ? await db.from('linkedin_templates').update(row).eq('tenant_id', ctx.tenant.id).eq('id', id)
    : await db.from('linkedin_templates').insert({ ...row, tenant_id: ctx.tenant.id, created_by: ctx.email });
  if (error) back(path, 'err', error.message);
  revalidatePath(`/t/${slug}/linkedin`, 'layout');
  back(path, 'ok', id ? `Saved “${name}”.` : `Template “${name}” created.`);
}

export async function deleteTemplate(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  await createAdminClient().from('linkedin_templates').delete().eq('tenant_id', ctx.tenant.id).eq('id', id);
  revalidatePath(`/t/${slug}/linkedin`, 'layout');
  back(`/t/${slug}/linkedin/templates`, 'ok', 'Template deleted. Messages already queued from it are kept.');
}

/* ---------- Kö ---------- */

const minutes = (v: FormDataEntryValue | null, fallback: number) => {
  const m = String(v ?? '').match(/^(\d{1,2}):(\d{2})$/);
  return m ? Math.min(1439, Number(m[1]) * 60 + Number(m[2])) : fallback;
};

export async function saveQueueSettings(slug: string, fd: FormData) {
  const ctx = await getTenantContext(slug);
  const path = `/t/${slug}/linkedin/outreach`;
  if (!ctx.canManage) back(path, 'err', 'Only admins can change the sending rules.');
  const int = (k: string, lo: number, hi: number, d: number) => { const n = Math.round(Number(fd.get(k))); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const start = minutes(fd.get('window_start'), 480);
  const end = minutes(fd.get('window_end'), 990);
  if (end <= start) back(path, 'err', 'The sending window must end after it starts.');
  const minGap = int('min_gap', 1, 240, 8);
  const maxGap = Math.max(minGap, int('max_gap', 1, 480, 22));
  const { error } = await createAdminClient().from('linkedin_settings').upsert({
    tenant_id: ctx.tenant.id, daily_limit: int('daily_limit', 1, MAX_DAILY_LIMIT, 30), window_start: start, window_end: end,
    min_gap: minGap, max_gap: maxGap, weekdays_only: fd.get('weekdays_only') === 'on',
    updated_by: ctx.email, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' });
  if (error) back(path, 'err', error.message);
  revalidatePath(path);
  back(path, 'ok', 'Sending rules saved.');
}

export async function setQueuePaused(slug: string, paused: boolean) {
  const ctx = await getTenantContext(slug);
  await createAdminClient().from('linkedin_settings').upsert({ tenant_id: ctx.tenant.id, paused, updated_by: ctx.email, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' });
  revalidatePath(`/t/${slug}/linkedin`, 'layout');
  back(`/t/${slug}/linkedin/outreach`, 'ok', paused ? 'The queue is paused – nothing more is sent until you resume it.' : 'The queue is running again.');
}

export async function clearQueue(slug: string) {
  const ctx = await getTenantContext(slug);
  const { data } = await createAdminClient().from('linkedin_outreach').update({ status: 'cancelled' }).eq('tenant_id', ctx.tenant.id).eq('status', 'queued').select('id');
  revalidatePath(`/t/${slug}/linkedin`, 'layout');
  back(`/t/${slug}/linkedin/outreach`, 'ok', `${data?.length ?? 0} queued messages removed.`);
}

/** Aktiverar en mall för valda personer: lägger ett personligt meddelande per person i kön. */
export async function queueWithTemplate(slug: string, returnTo: string, fd: FormData) {
  const ctx = await getTenantContext(slug);
  const t = ctx.tenant.id;
  const templateId = String(fd.get('template_id') ?? '');
  const ids = [...new Set(fd.getAll('ids').map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 500);
  if (!templateId) back(returnTo, 'err', 'Choose a template first.');
  if (!ids.length) back(returnTo, 'err', 'Tick the people the message should go to.');
  const db = createAdminClient();
  const [{ data: tpl }, { data: people }, { data: open }, blocklist] = await Promise.all([
    db.from('linkedin_templates').select('id, name, note, message').eq('tenant_id', t).eq('id', templateId).maybeSingle(),
    db.from('contacts').select('id, full_name, title, email, linkedin_url, company_id, companies(name, domain)').eq('tenant_id', t).in('id', ids),
    db.from('linkedin_outreach').select('contact_id').eq('tenant_id', t).in('contact_id', ids).in('status', ['queued', 'invite_pending', 'message_scheduled', 'sending']),
    listBlocklist(t),
  ]);
  if (!tpl) back(returnTo, 'err', 'The template was not found.');
  const busy = new Set((open ?? []).map((o) => o.contact_id));
  const blocked = blocklist.length ? blockMatcher(blocklist) : null;
  const now = Date.now();
  let skippedBusy = 0, skippedBlocked = 0, skippedNoUrl = 0;
  const rows: Record<string, unknown>[] = [];
  for (const [i, p] of (people ?? []).entries() as any) {
    if (!p.linkedin_url) { skippedNoUrl++; continue; }
    if (busy.has(p.id)) { skippedBusy++; continue; }
    if (blocked?.(p, p.companies?.name ?? '')) { skippedBlocked++; continue; }
    const vars = { full_name: p.full_name, title: p.title, company: p.companies?.name ?? null };
    rows.push({
      tenant_id: t, company_id: p.company_id, contact_id: p.id, user_email: ctx.email, profile_url: p.linkedin_url,
      status: 'queued', template_id: tpl!.id, message: renderTemplate(tpl!.message, vars),
      invite_note: tpl!.note ? renderTemplate(tpl!.note, vars).slice(0, 300) : null, delay_days: 1,
      queued_at: new Date(now + i).toISOString(), // behåller ordningen
    });
  }
  if (rows.length) {
    const { error } = await db.from('linkedin_outreach').insert(rows);
    if (error) back(returnTo, 'err', error.message);
  }
  revalidatePath(`/t/${slug}/linkedin`, 'layout');
  const skipped = [skippedBusy && `${skippedBusy} already have an active LinkedIn outreach`, skippedBlocked && `${skippedBlocked} are on the do-not-contact list`, skippedNoUrl && `${skippedNoUrl} have no LinkedIn profile`].filter(Boolean).join(', ');
  back(returnTo, rows.length ? 'ok' : 'err', `${rows.length} ${rows.length === 1 ? 'person' : 'people'} added to the queue with “${tpl!.name}”.${skipped ? ` Skipped: ${skipped}.` : ''}`);
}
