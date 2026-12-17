import { AsyncLocalStorage } from 'node:async_hooks';

/** Vad ett schemalagt jobb gjorde för en kund under en körning. */
export type TenantAcc = { counts: Record<string, number>; errors: string[]; warnings: string[] };
const store = new AsyncLocalStorage<Map<string, TenantAcc>>();

function acc(tenantId: string): TenantAcc | null {
  const m = store.getStore();
  if (!m || !tenantId) return null;
  let a = m.get(tenantId);
  if (!a) { a = { counts: {}, errors: [], warnings: [] }; m.set(tenantId, a); }
  return a;
}

/** Kör fn och samlar ihop allt som rapporteras per kund med track/trackError/trackWarning. */
export async function withTenantTracking<T>(fn: () => Promise<T>): Promise<{ result: T; byTenant: Map<string, TenantAcc> }> {
  const m = new Map<string, TenantAcc>();
  const result = await store.run(m, fn);
  return { result, byTenant: m };
}

export function track(tenantId: string, key: string, n = 1) {
  const a = acc(tenantId);
  if (a && n) a.counts[key] = (a.counts[key] ?? 0) + n;
}
export function trackError(tenantId: string, msg: string) {
  const a = acc(tenantId);
  if (a && a.errors.length < 20) a.errors.push(msg.slice(0, 300));
}
export function trackWarning(tenantId: string, msg: string) {
  const a = acc(tenantId);
  if (a && a.warnings.length < 20) a.warnings.push(msg.slice(0, 300));
}
