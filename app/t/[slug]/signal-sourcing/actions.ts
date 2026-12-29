'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getIntegrationWithSecret } from '@/lib/integrations';
import { checkOpenAiModel, resolveCompanyList, runSourcing, SOURCING_GRADES, SOURCING_TYPES, toModelId } from '@/lib/signal-sourcing';

const int = (v: FormDataEntryValue | null, min: number, max: number, def: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export async function saveSourcing(slug: string, fd: FormData) {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) redirect(`/t/${slug}/signal-sourcing?err=${encodeURIComponent('Only admins can change Signal Sourcing.')}`);
  const target = ['fit', 'audience', 'all'].includes(String(fd.get('target'))) ? String(fd.get('target')) : 'audience';
  const companyList = String(fd.get('company_list') ?? '').slice(0, 100_000);
  const company_ids = companyList.trim() ? await resolveCompanyList(ctx.tenant.id, companyList) : [];
  // Modellnamnet görs om till API-ID och kontrolleras mot kundens OpenAI-konto.
  const typed = String(fd.get('model') ?? '').trim();
  let model: string | null = toModelId(typed) || null;
  let modelNote = '';
  if (model) {
    const intg = await getIntegrationWithSecret(ctx.tenant.id, { provider: 'openai' });
    const check = intg ? await checkOpenAiModel(intg.secret, model) : { ok: null, suggestions: [] as string[] };
    if (check.ok === false) {
      modelNote = `“${typed}” is not a model ID on your OpenAI account, so the model field was cleared and the default model is used.`
        + (check.suggestions.length ? ` Model IDs you can use: ${check.suggestions.join(', ')}.` : '');
      model = null;
    } else if (model !== typed) modelNote = `The model was saved as its API ID: ${model}.`;
  }
  const row = {
    tenant_id: ctx.tenant.id,
    enabled: fd.get('enabled') === 'on',
    target,
    fit_grades: fd.getAll('fit_grades').map(String).filter((g) => (SOURCING_GRADES as readonly string[]).includes(g)),
    company_list: '',
    company_ids,
    signal_types: fd.getAll('signal_types').map(String).filter((t) => (SOURCING_TYPES as string[]).includes(t)),
    instructions: String(fd.get('instructions') ?? '').slice(0, 3000),
    lookback_days: int(fd.get('lookback_days'), 1, 365, 30),
    recheck_days: int(fd.get('recheck_days'), 1, 365, 7),
    focus_recheck_days: int(fd.get('focus_recheck_days'), 1, 365, 1),
    companies_per_day: int(fd.get('companies_per_day'), 1, 1000, 20),
    max_tokens_per_day: int(fd.get('max_tokens_per_day'), 1000, 50_000_000, 300_000),
    model,
    updated_by: ctx.email,
    updated_at: new Date().toISOString(),
  };
  const { error } = await createAdminClient().from('signal_sourcing').upsert(row, { onConflict: 'tenant_id' });
  if (error) redirect(`/t/${slug}/signal-sourcing?err=${encodeURIComponent(error.message)}`);
  revalidatePath(`/t/${slug}/signal-sourcing`);
  redirect(`/t/${slug}/signal-sourcing?saved=1${company_ids.length ? `&listed=${company_ids.length}` : ''}${modelNote ? `&model=${encodeURIComponent(modelNote)}` : ''}`);
}

const STOP_TEXT: Record<string, string> = {
  disabled: 'The flow is turned off.', no_openai: 'Connect ChatGPT (OpenAI) or Claude (Anthropic) under Settings first.',
  no_signal_types: 'Choose at least one signal type.', daily_company_limit: 'The daily company limit is reached.',
  daily_token_limit: 'The daily token budget is used up.', nothing_due: 'No companies are due for a check right now.',
  time: 'Stopped after the time limit – the rest is picked up by the hourly run.',
};

export async function runSourcingNow(slug: string) {
  const ctx = await getTenantContext(slug);
  if (!ctx.canManage) redirect(`/t/${slug}/signal-sourcing?err=${encodeURIComponent('Only admins can run Signal Sourcing.')}`);
  const r = await runSourcing(ctx.tenant.id, { trigger: 'manual', maxCompanies: 5, deadline: Date.now() + 230_000, force: true });
  revalidatePath(`/t/${slug}/signal-sourcing`);
  const msg = r.error ? `Error: ${r.error}`
    : `Checked ${r.companies} ${r.companies === 1 ? 'company' : 'companies'}, found ${r.signals_created} new ${r.signals_created === 1 ? 'signal' : 'signals'}, used ${r.tokens.toLocaleString('en-US')} tokens.${r.stopped ? ' ' + (STOP_TEXT[r.stopped] ?? r.stopped) : ''}`;
  redirect(`/t/${slug}/signal-sourcing?ran=${encodeURIComponent(msg)}`);
}
