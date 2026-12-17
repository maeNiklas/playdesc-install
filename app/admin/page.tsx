import Link from 'next/link';
import { requirePlatformAdmin } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { Sidebar } from '../components/Sidebar';
import { CreateTenantForm } from './CreateTenantForm';
import { deleteTenant } from './actions';
import { tenantHealthOverview } from '@/lib/cron-runs';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const ctx = await requirePlatformAdmin();
  const db = createAdminClient();
  const [{ data: tenants }, { data: members }] = await Promise.all([
    db.from('tenants').select('id, name, slug, created_at').order('name'),
    db.from('memberships').select('tenant_id, email, role'),
  ]);
  // Räkna i databasen per kund – att hämta raderna slår i taket på 1 000 rader och ger fel siffror.
  const totals = new Map(await Promise.all((tenants ?? []).map(async (t) => {
    const [{ count: companies }, { count: signals }] = await Promise.all([
      db.from('companies').select('id', { count: 'exact', head: true }).eq('tenant_id', t.id),
      db.from('events').select('id', { count: 'exact', head: true }).eq('tenant_id', t.id).in('status', ['new', 'seen', 'snoozed']),
    ]);
    return [t.id, { companies: companies ?? 0, signals: signals ?? 0 }] as const;
  })));
  const health = await tenantHealthOverview().catch(() => new Map<string, { errors: number; warnings: number }>());
  const count = (rows: any[] | null, id: string) => (rows ?? []).filter((r) => r.tenant_id === id).length;

  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin memberships={ctx.memberships} active="admin" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#111827' }}>A</span>Admin – customers</div></div>
        <div className="page"><div className="page-inner wide">
          <div className="card">
            <h2>Customers ({tenants?.length ?? 0})</h2>
            <div className="preview">
              <table className="plain">
                <thead><tr><th>Customer</th><th>Superadmin</th><th>Users</th><th>Companies</th><th>Active signals</th><th>Jobs (24 h)</th><th>Created</th><th></th></tr></thead>
                <tbody>
                  {(tenants ?? []).map((t) => {
                    const supers = (members ?? []).filter((m) => m.tenant_id === t.id && m.role === 'superadmin').map((m) => m.email);
                    return (
                      <tr key={t.id}>
                        <td><Link href={`/t/${t.slug}`} style={{ fontWeight: 500 }}>{t.name}</Link><div className="muted">/t/{t.slug}</div></td>
                        <td>{supers.join(', ') || <span className="muted">–</span>}</td>
                        <td className="num">{count(members, t.id)}</td>
                        <td className="num">{totals.get(t.id)?.companies ?? 0}</td>
                        <td className="num">{totals.get(t.id)?.signals ?? 0}</td>
                        <td>{(() => {
                          const h = health.get(t.id);
                          const color = h?.errors ? 'var(--hot)' : h?.warnings ? 'var(--warm)' : 'var(--ok)';
                          const text = h?.errors ? `${h.errors} errors` : h?.warnings ? `${h.warnings} warnings` : 'OK';
                          return <Link href={`/t/${t.slug}/settings?tab=health`} style={{ color, fontWeight: 600 }}>● {text}</Link>;
                        })()}</td>
                        <td className="muted">{new Date(t.created_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm' })}</td>
                        <td>
                          <div className="acts">
                            <Link className="btn" href={`/t/${t.slug}`}>Open</Link>
                            <Link className="btn" href={`/t/${t.slug}/settings`}>Settings</Link>
                            <details className="danger">
                              <summary className="btn">Delete</summary>
                              <form action={deleteTenant} className="form" style={{ marginTop: 8 }}>
                                <input type="hidden" name="id" value={t.id} />
                                <label htmlFor={`c-${t.id}`}>Type <b>{t.slug}</b> to delete the customer and all its data<input id={`c-${t.id}`} name="confirm" autoComplete="off" /></label>
                                <button className="btn danger-btn">Delete permanently</button>
                              </form>
                            </details>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!tenants?.length && <tr><td colSpan={8} className="muted">No customers yet. Create the first one below.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card">
            <h2>New customer</h2>
            <p className="muted" style={{ margin: 0 }}>The customer gets its own isolated Opportunity Desk. The superadmin can then invite users and get the API key for Clay.</p>
            <CreateTenantForm />
          </div>
        </div></div>
      </div>
    </div>
  );
}
