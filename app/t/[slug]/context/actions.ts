'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { CONTEXT_FIELDS, MAX_FILE_CHARS } from '@/lib/context';
import { getAi } from '@/lib/ai';
import { normalizeWebsite, scanWebsite } from '@/lib/website-scan';

export async function saveContext(slug: string, _: unknown, fd: FormData) {
  const ctx = await getTenantContext(slug);
  const fields: Record<string, string> = {};
  for (const f of CONTEXT_FIELDS) {
    const v = String(fd.get(f.key) ?? '').trim().slice(0, 5000);
    if (v) fields[f.key] = v;
  }
  const website = String(fd.get('website') ?? '').trim().slice(0, 500);
  if (website) fields.website = website;
  const { error } = await ctx.supabase.from('tenant_context').upsert(
    { tenant_id: ctx.tenant.id, fields, updated_by: ctx.email, updated_at: new Date().toISOString() },
    { onConflict: 'tenant_id' },
  );
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/context`);
  return { ok: 'Context saved. It is now used when the AI drafts emails.' };
}

export async function uploadContextFiles(slug: string, _: unknown, fd: FormData) {
  const ctx = await getTenantContext(slug);
  const files = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { error: 'Choose one or more .md files.' };
  const rows = [];
  for (const f of files.slice(0, 20)) {
    if (!/\.(md|markdown|txt)$/i.test(f.name)) return { error: `${f.name} is not a Markdown (.md) file.` };
    const content = (await f.text()).replace(/\u0000/g, '');
    if (!content.trim()) return { error: `${f.name} is empty.` };
    if (content.length > MAX_FILE_CHARS) return { error: `${f.name} is too large (max ${MAX_FILE_CHARS / 1000}k characters).` };
    rows.push({ tenant_id: ctx.tenant.id, name: f.name.slice(0, 200), content, uploaded_by: ctx.email });
  }
  const { error } = await ctx.supabase.from('tenant_context_files').insert(rows);
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}/context`);
  return { ok: rows.length === 1 ? `Uploaded ${rows[0].name}.` : `Uploaded ${rows.length} files.` };
}

export async function deleteContextFile(slug: string, fd: FormData) {
  const ctx = await getTenantContext(slug);
  await ctx.supabase.from('tenant_context_files').delete().eq('id', String(fd.get('id'))).eq('tenant_id', ctx.tenant.id);
  revalidatePath(`/t/${slug}/context`);
}

export async function saveContextDoc(slug: string, kind: 'listening' | 'email_guide', _: unknown, fd: FormData) {
  const ctx = await getTenantContext(slug);
  const file = fd.get('file');
  let content = String(fd.get('content') ?? '');
  let name: string | null = String(fd.get('name') ?? '') || null;
  if (file instanceof File && file.size > 0) {
    if (!/\.(md|markdown|txt)$/i.test(file.name)) return { error: `${file.name} is not a Markdown (.md) file.` };
    content = await file.text();
    name = file.name.slice(0, 200);
  }
  content = content.replace(/\u0000/g, '').trim();
  if (content.length > MAX_FILE_CHARS) return { error: `Too long (max ${MAX_FILE_CHARS / 1000}k characters).` };
  const col = kind === 'listening' ? 'listening' : 'email_guide';
  const { error } = await ctx.supabase.from('tenant_context').upsert(
    { tenant_id: ctx.tenant.id, [col]: content || null, [`${col}_name`]: content ? name : null, [`${col}_updated_by`]: ctx.email, [`${col}_updated_at`]: new Date().toISOString() },
    { onConflict: 'tenant_id' },
  );
  if (error) return { error: error.message };
  revalidatePath(`/t/${slug}`, 'layout');
  if (!content) return { ok: 'Removed.' };
  return { ok: kind === 'listening' ? 'Saved. Agents read it through MCP to decide which signals matter.' : 'Saved. The AI now follows these instructions whenever anyone drafts an email.' };
}

const SCAN_KEYS = ['company', 'offering', 'icp', 'personas', 'proof', 'tone'] as const;
export type ScanResult = { error?: string; ok?: string; website?: string; suggestions?: Partial<Record<(typeof SCAN_KEYS)[number], string>>; sources?: string[] };

/** Läser webbplatsen och låter AI föreslå innehåll till kontextfälten. Sparar ingenting – användaren granskar först. */
export async function scanWebsiteForContext(slug: string, _: unknown, fd: FormData): Promise<ScanResult> {
  const ctx = await getTenantContext(slug);
  let url: URL;
  try { url = normalizeWebsite(String(fd.get('website') ?? '')); } catch (e) { return { error: (e as Error).message }; }
  const ai = await getAi(ctx.tenant.id);
  if (!ai) return { error: 'No AI is connected. Add an AI key under Settings → Integrations, or set ANTHROPIC_API_KEY.' };

  let material = '';
  let sources: string[] = [];
  try {
    const pages = await scanWebsite(url);
    sources = pages.map((p) => p.url);
    material = pages.map((p) => `### ${p.title || p.url}\nURL: ${p.url}\n${p.text}`).join('\n\n');
  } catch (e) {
    if (!/read|public|find/i.test((e as Error).message)) return { error: (e as Error).message };
  }
  // Sidor som byggs helt i JavaScript ger nästan ingen text – låt då AI:n söka på webben i stället.
  if (material.length < 800) {
    try {
      const r = await ai.searchWeb(`Research the company behind ${url.toString()}. Read the website and summarize factually: what the company does, products/services and the problems they solve, who the customers are (industries, company size, regions), which roles they sell to, named customers/cases/results, and how they describe themselves. Only include facts you find.`);
      material = r.text;
      sources = [url.toString(), ...r.sources.map((s) => s.url)].slice(0, 10);
    } catch (e) {
      return { error: `Could not read the website: ${(e as Error).message}` };
    }
  }
  if (material.trim().length < 200) return { error: `Found too little text on ${url.hostname} to understand the offering.` };

  const prompt = `You are helping a B2B sales team describe their own company so an AI can write good sales emails and judge buying signals.
Below is text scraped from the company's website (${url.hostname}). Based ONLY on that text, fill in the fields.
Write in the same language as the website. Be concrete and concise (bullet points are fine). Never invent customers, numbers or claims that are not in the text. If the text says nothing relevant for a field, return an empty string for it.

Fields:
- company: What the company does, in 2–4 sentences.
- offering: Products/services they sell and the problems each one solves.
- icp: Who seems to be a good-fit customer: industries, company size, regions, other traits.
- personas: Roles/titles they sell to and what those people care about.
- proof: Named customers, case studies, results and numbers mentioned on the site.
- tone: How the company sounds (tone of voice, typical words and phrases).

Answer with JSON only, no other text: {"company":"","offering":"","icp":"","personas":"","proof":"","tone":""}

WEBSITE TEXT:
${material.slice(0, 45_000)}`;

  let raw: string;
  try { raw = await ai.complete(prompt, 3000); } catch (e) { return { error: `The AI could not summarize the website: ${(e as Error).message}` }; }
  const json = raw.match(/\{[\s\S]*\}/)?.[0];
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(json ?? ''); } catch { return { error: 'The AI returned an answer that could not be read. Try again.' }; }
  const suggestions: ScanResult['suggestions'] = {};
  for (const k of SCAN_KEYS) {
    const v = parsed[k];
    const text = Array.isArray(v) ? v.map((x) => `- ${String(x)}`).join('\n') : typeof v === 'string' ? v : '';
    if (text.trim()) suggestions[k] = text.trim().slice(0, 5000);
  }
  if (!Object.keys(suggestions).length) return { error: `Could not work out the offering from ${url.hostname}.` };
  return {
    ok: `Read ${sources.length} page${sources.length === 1 ? '' : 's'} on ${url.hostname} and filled in ${Object.keys(suggestions).length} fields below. Review them and click "Save context".`,
    website: url.toString(), suggestions, sources,
  };
}
