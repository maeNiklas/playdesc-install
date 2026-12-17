'use server';

import { revalidatePath } from 'next/cache';
import { getAi, type WebSource } from '@/lib/ai';
import { getTenantContext } from '@/lib/auth';
import { contextPrompt, getListeningBrief } from '@/lib/context';
import { getCrm } from '@/lib/crm';
import { getIcpSettings, icpPrompt } from '@/lib/icp';
import { crmHitsAsText, searchCrm } from '@/lib/crm/search';

export type SourceResult = { id?: string; query: string; text: string; sources: WebSource[]; provider: string; created_at: string };

export async function runSourceSearch(slug: string, query: string, where: { web: boolean; crm: boolean } = { web: true, crm: false }): Promise<{ result?: SourceResult; error?: string }> {
  const ctx = await getTenantContext(slug);
  const q = query.trim().slice(0, 4000);
  if (!q) return { error: 'Write what you want to search for.' };
  const ai = await getAi(ctx.tenant.id);
  if (!ai) return { error: 'No AI account is connected. A superadmin can connect ChatGPT or Claude under Settings → Integrations.' };

  if (!where.web && !where.crm) return { error: 'Choose where to search – the web, your CRM or both.' };

  let crmText = '', crmLabel = '', crmSources: WebSource[] = [];
  if (where.crm) {
    const crm = await getCrm(ctx.tenant.id);
    if (!crm) return { error: 'No CRM is connected. A superadmin can connect Attio or HubSpot under Settings → Integrations.' };
    crmLabel = crm.label;
    try {
      // Låt AI:n plocka ut sökord (bolag, domäner, personer, titlar, branscher) ur frågan.
      let keywords: string[] = [];
      try {
        const out = await ai.complete(`Extract up to 10 short search keywords from this request for filtering CRM records by company name, domain, industry, person name, job title or email. Include synonyms/translations in English and the request's language where useful (e.g. "CFO", "finance director", "ekonomichef"). Reply ONLY with a JSON array of strings. If the request asks for everything or gives no filterable terms, reply [].\n\nREQUEST:\n${q}`, 300);
        keywords = JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1) || '[]').filter((k: unknown) => typeof k === 'string').slice(0, 10);
      } catch { keywords = []; }
      const hits = await searchCrm(crm, keywords);
      crmText = crmHitsAsText(crm.label, hits) + (keywords.length ? `\n(Filtered on: ${keywords.join(', ')})` : '');
      crmSources = hits.companies.slice(0, 30).map((c) => ({ url: c.url, title: `${c.name} – ${crm.label}` }));
    } catch (e: any) {
      return { error: `Could not search ${crmLabel}: ` + String(e?.message ?? e).slice(0, 200) };
    }
  }

  const [background, listening, icp] = await Promise.all([contextPrompt(ctx.tenant.id, ctx.tenant.name), getListeningBrief(ctx.tenant.id), getIcpSettings(ctx.tenant.id)]);
  const scope = where.web && where.crm
    ? `Use BOTH web search and the CRM data below. Clearly say which companies/people already exist in ${crmLabel} (link to them) and which are new.`
    : where.crm
      ? `Answer ONLY from the CRM data below – do not search the web or add outside facts. If the data does not answer the request, say so. Link to CRM records where relevant.`
      : 'Search the web to answer the request.';
  const prompt = `${background.slice(0, 6000)}${listening.content ? `What ${ctx.tenant.name} listens for (use it to judge relevance):\n${listening.content.slice(0, 4000)}\n\n` : ''}${icpPrompt(icp)}You are a B2B sales researcher working for ${ctx.tenant.name}. ${scope}
${crmText ? `\n${crmText}\n\n` : ''}Rules:
- Follow the request exactly, including any sources, sites, countries, industries or time periods it names.
- Leave out companies that meet a disqualification criterion. When looking for new companies, prioritise ones that meet the qualification criteria and resemble the reference customers, and say which qualification criteria each one meets.
- Prefer recent, verifiable information and cite your sources. Never invent companies, people, numbers or dates.
- Structure the answer with short headings or bullet points. For each relevant company give: company name, what happened and when, why it matters for ${ctx.tenant.name}, and any named people with their role.
- Answer in the same language as the request.

REQUEST:
${q}`;
  try {
    const r = where.web ? await ai.searchWeb(prompt) : { text: (await ai.complete(prompt, 4000)).trim(), sources: [] as WebSource[] };
    if (!r.text) return { error: 'The search returned no answer. Try rephrasing the request.' };
    const label = [ai.label, [where.web && 'Web', where.crm && crmLabel].filter(Boolean).join(' + ')].join(' · ');
    const row = { tenant_id: ctx.tenant.id, user_email: ctx.email, query: q, result_text: r.text, sources: [...crmSources, ...r.sources].slice(0, 60), provider: label };
    const { data } = await ctx.supabase.from('source_searches').insert(row).select('id, created_at').single();
    revalidatePath(`/t/${slug}/source`);
    return { result: { id: data?.id, query: q, text: r.text, sources: row.sources, provider: label, created_at: data?.created_at ?? new Date().toISOString() } };
  } catch (e: any) {
    return { error: 'The search failed: ' + String(e?.message ?? e).slice(0, 300) };
  }
}

export async function deleteSourceSearch(slug: string, id: string) {
  const ctx = await getTenantContext(slug);
  await ctx.supabase.from('source_searches').delete().eq('id', id).eq('tenant_id', ctx.tenant.id);
  revalidatePath(`/t/${slug}/source`);
}
