import 'server-only';
import type { EmailDefaults, EmailInstruction } from './email-prefs';
import { createAdminClient } from './supabase/admin';

export async function getEmailDefaults(tenantId: string): Promise<EmailDefaults> {
  const { data } = await createAdminClient().from('tenants')
    .select('email_language, email_sequence_steps, email_days_between').eq('id', tenantId).maybeSingle();
  return { language: data?.email_language ?? 'Swedish', steps: data?.email_sequence_steps ?? 1, daysBetween: data?.email_days_between ?? 3 };
}

/** Sparade skrivinstruktioner: kundgemensamma (contact_id null) och, om angivet, för en viss kontakt. */
export async function getEmailInstructions(tenantId: string, opts: { contactId?: string | null; all?: boolean } = {}): Promise<EmailInstruction[]> {
  let q = createAdminClient().from('email_instructions').select('id, contact_id, instruction, created_by, created_at')
    .eq('tenant_id', tenantId).order('created_at').limit(300);
  if (!opts.all) q = opts.contactId ? q.or(`contact_id.is.null,contact_id.eq.${opts.contactId}`) : q.is('contact_id', null);
  const { data } = await q;
  return (data ?? []) as EmailInstruction[];
}

export function instructionsPrompt(list: EmailInstruction[], contactName?: string | null) {
  const general = list.filter((i) => !i.contact_id).slice(-40);
  const personal = list.filter((i) => i.contact_id).slice(-20);
  if (!general.length && !personal.length) return '';
  let s = 'WRITING INSTRUCTIONS saved by the team from earlier feedback – always follow them (if two conflict, the later one wins):\n';
  s += general.map((i) => `- ${i.instruction}`).join('\n');
  if (personal.length) s += `${general.length ? '\n' : ''}For ${contactName ?? 'this person'} specifically:\n` + personal.map((i) => `- ${i.instruction}`).join('\n');
  return s + '\n\n';
}
