import 'server-only';
import { createAdminClient } from './supabase/admin';

export const CONTEXT_FIELDS = [
  { key: 'company', label: 'About us', hint: 'What the company does, in a few sentences.' },
  { key: 'offering', label: 'Offering', hint: 'Products/services we sell and the problems they solve.' },
  { key: 'icp', label: 'Ideal customer profile (ICP)', hint: 'Industries, company size, regions, tech stack – who is a good fit and who is not.' },
  { key: 'personas', label: 'Buyer personas', hint: 'Roles we sell to and what they care about.' },
  { key: 'signals', label: 'Signals that matter', hint: 'Which events are strong reasons to reach out, and why.' },
  { key: 'proof', label: 'Customer cases & proof points', hint: 'Reference customers, results and numbers we can mention.' },
  { key: 'tone', label: 'Tone of voice', hint: 'How our emails should sound. Words to use or avoid.' },
  { key: 'notes', label: 'Other notes', hint: 'Anything else the AI and the team should know.' },
] as const;

export type ContextKey = (typeof CONTEXT_FIELDS)[number]['key'];
export type TenantContext = { fields: Partial<Record<ContextKey | 'website', string>>; updated_by: string | null; updated_at: string | null };

export type ContextFile = { id: string; name: string; content: string; uploaded_by: string | null; created_at: string };
export const MAX_FILE_CHARS = 200_000;

export async function listContextFiles(tenantId: string): Promise<ContextFile[]> {
  const { data } = await createAdminClient().from('tenant_context_files').select('id, name, content, uploaded_by, created_at')
    .eq('tenant_id', tenantId).order('created_at');
  return (data ?? []) as ContextFile[];
}

export type ListeningBrief = { content: string; name: string | null; updated_by: string | null; updated_at: string | null };

export async function getListeningBrief(tenantId: string): Promise<ListeningBrief> {
  const { data } = await createAdminClient().from('tenant_context')
    .select('listening, listening_name, listening_updated_by, listening_updated_at').eq('tenant_id', tenantId).maybeSingle();
  return { content: data?.listening ?? '', name: data?.listening_name ?? null, updated_by: data?.listening_updated_by ?? null, updated_at: data?.listening_updated_at ?? null };
}

export type ContextMarkdownDoc = ListeningBrief;

export async function getEmailGuide(tenantId: string): Promise<ContextMarkdownDoc> {
  const { data } = await createAdminClient().from('tenant_context')
    .select('email_guide, email_guide_name, email_guide_updated_by, email_guide_updated_at').eq('tenant_id', tenantId).maybeSingle();
  return { content: data?.email_guide ?? '', name: data?.email_guide_name ?? null, updated_by: data?.email_guide_updated_by ?? null, updated_at: data?.email_guide_updated_at ?? null };
}

export async function getTenantContextDoc(tenantId: string): Promise<TenantContext> {
  const { data } = await createAdminClient().from('tenant_context').select('fields, updated_by, updated_at').eq('tenant_id', tenantId).maybeSingle();
  return { fields: (data?.fields ?? {}) as TenantContext['fields'], updated_by: data?.updated_by ?? null, updated_at: data?.updated_at ?? null };
}

/** Kontexten som text för AI-prompter. Tom sträng om inget är ifyllt. */
export function contextAsText(doc: TenantContext, maxChars = 8000) {
  const parts = CONTEXT_FIELDS.filter((f) => doc.fields[f.key]?.trim()).map((f) => `## ${f.label}\n${doc.fields[f.key]!.trim()}`);
  if (doc.fields.website?.trim()) parts.unshift(`Website: ${doc.fields.website.trim()}`);
  return parts.join('\n\n').slice(0, maxChars);
}

/** Fält + uppladdade filer som en text, begränsad i längd. */
export function fullContextText(doc: TenantContext, files: ContextFile[], maxChars = 30000) {
  const parts = [contextAsText(doc, maxChars)];
  for (const f of files) parts.push(`## File: ${f.name}\n${f.content.trim()}`);
  return parts.filter(Boolean).join('\n\n').slice(0, maxChars);
}

export async function contextPrompt(tenantId: string, who: string) {
  const [doc, files] = await Promise.all([getTenantContextDoc(tenantId), listContextFiles(tenantId)]);
  const text = fullContextText(doc, files);
  return text ? `Background about ${who} (the seller) – use it, but never invent facts beyond it:\n${text}\n\n` : '';
}
