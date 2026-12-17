import { getAi } from '@/lib/ai';
import { getTenantContext } from '@/lib/auth';
import { listIntegrations, PROVIDERS } from '@/lib/integrations';
import { Sidebar } from '../../../components/Sidebar';
import type { SourceResult } from './actions';
import { SourceSearch } from './SourceSearch';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function SourcePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  const [ai, integrations, { data }] = await Promise.all([
    getAi(ctx.tenant.id),
    listIntegrations(ctx.tenant.id),
    ctx.supabase.from('source_searches').select('id, query, result_text, sources, provider, created_at')
      .eq('tenant_id', ctx.tenant.id).order('created_at', { ascending: false }).limit(15),
  ]);
  const crm = integrations.find((i) => i.kind === 'crm');
  const history: SourceResult[] = (data ?? []).map((r: any) => ({ id: r.id, query: r.query, text: r.result_text ?? '', sources: r.sources ?? [], provider: r.provider ?? '', created_at: r.created_at }));
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="source" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#c2410c' }}>S</span>{ctx.tenant.name} · Source</div></div>
        <div className="page"><div className="page-inner">
          <SourceSearch slug={slug} enabled={Boolean(ai)} provider={ai?.label ?? null} crm={crm ? PROVIDERS[crm.provider].label : null} history={history} />
        </div></div>
      </div>
    </div>
  );
}
