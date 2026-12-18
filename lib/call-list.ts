import 'server-only';
import { randomBytes } from 'node:crypto';
import { buildGroups, HEAT_LABEL, heat, type DeskCompany, type DeskContact, type Group } from './desk';
import { loadDeskData } from './desk-data';
import { blockMatcher, listBlocklist, markBlocked } from './blocklist';
import { createAdminClient } from './supabase/admin';

export async function getCallListLink(tenantId: string) {
  const { data } = await createAdminClient().from('tenants').select('call_list_token, call_list_created_at').eq('id', tenantId).maybeSingle();
  return data?.call_list_token ? { token: data.call_list_token as string, created_at: data.call_list_created_at as string | null } : null;
}

export async function createCallListLink(tenantId: string) {
  const token = 'cl_' + randomBytes(18).toString('base64url');
  await createAdminClient().from('tenants').update({ call_list_token: token, call_list_created_at: new Date().toISOString() }).eq('id', tenantId);
  return token;
}

export async function revokeCallListLink(tenantId: string) {
  await createAdminClient().from('tenants').update({ call_list_token: null, call_list_created_at: null }).eq('id', tenantId);
}

export async function tenantFromCallList(token: string) {
  return (await resolveCallList(token))?.tenant ?? null;
}

export type CallListRef = { tenant: { id: string; name: string }; list: { id: string; name: string } | null };

/** En ringlistlänk: huvudlistan (kundens länk) eller en namngiven lista (t.ex. "Maja"). */
export async function resolveCallList(token: string): Promise<CallListRef | null> {
  if (!/^cl_[A-Za-z0-9_-]{20,}$/.test(token ?? '')) return null;
  const db = createAdminClient();
  const { data: t } = await db.from('tenants').select('id, name').eq('call_list_token', token).maybeSingle();
  if (t) return { tenant: t as { id: string; name: string }, list: null };
  const { data: l } = await db.from('call_lists').select('id, name, tenants(id, name)').eq('token', token).maybeSingle();
  if (!l || !l.tenants) return null;
  return { tenant: l.tenants as unknown as { id: string; name: string }, list: { id: l.id as string, name: l.name as string } };
}

/* ---------- Namngivna listor ---------- */
export async function listCallLists(tenantId: string) {
  const db = createAdminClient();
  const { data } = await db.from('call_lists').select('id, name, token, created_at, created_by').eq('tenant_id', tenantId).order('created_at', { ascending: true });
  const lists = (data ?? []) as { id: string; name: string; token: string; created_at: string; created_by: string | null }[];
  const { data: items } = await db.from('call_list_items').select('list_id').eq('tenant_id', tenantId).limit(20000);
  const counts = new Map<string, number>();
  for (const i of items ?? []) counts.set(i.list_id, (counts.get(i.list_id) ?? 0) + 1);
  return lists.map((l) => ({ ...l, count: counts.get(l.id) ?? 0 }));
}

export async function createNamedList(tenantId: string, name: string, by: string | null) {
  const clean = name.trim().slice(0, 80);
  if (!clean) return { error: 'Give the list a name, e.g. the caller’s name.' };
  const token = 'cl_' + randomBytes(18).toString('base64url');
  const { data, error } = await createAdminClient().from('call_lists').insert({ tenant_id: tenantId, name: clean, token, created_by: by }).select('id, name').single();
  return error ? { error: error.message } : { ok: true, id: data.id as string, name: data.name as string };
}

/** Tar bort en namngiven lista – dess bolag kommer tillbaka till huvudlistan. */
export async function deleteNamedList(tenantId: string, listId: string) {
  await createAdminClient().from('call_lists').delete().eq('id', listId).eq('tenant_id', tenantId);
}

/** Flyttar bolag till en namngiven lista (från huvudlistan eller en annan lista). */
export async function moveToList(tenantId: string, listId: string, companyIds: string[]) {
  const db = createAdminClient();
  const { data: l } = await db.from('call_lists').select('id').eq('id', listId).eq('tenant_id', tenantId).maybeSingle();
  if (!l) return { error: 'List not found.' };
  const ids = [...new Set(companyIds)].slice(0, 500);
  const { data: ok } = await db.from('companies').select('id').eq('tenant_id', tenantId).in('id', ids);
  const valid = (ok ?? []).map((c) => c.id as string);
  if (!valid.length) return { error: 'No companies selected.' };
  await db.from('call_list_items').delete().eq('tenant_id', tenantId).in('company_id', valid);
  const { error } = await db.from('call_list_items').insert(valid.map((company_id) => ({ list_id: listId, tenant_id: tenantId, company_id })));
  return error ? { error: error.message } : { ok: true, moved: valid.length };
}

export type CallRow = {
  company_id: string; contact_id: string | null; phone_status: string | null; phone_at: string | null; other_people: number;
  rank: number; company: string; domain: string | null; person: string | null; title: string | null; observation: string;
  phone: string | null; email: string | null; linkedin: string | null; fit: string | null; heat: string; priority: number;
};

const SENIOR = /\b(vd|ceo|founder|grundare|owner|ägare|managing director|cfo|cto|coo|cmo|cro|chief|head of|director|direktör|chef|vp|vice president|partner)\b/i;
const date = (iso: string) => iso.slice(0, 10);
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Väljer den person som är bäst att ringa: med i signalen, har telefon, senior titel, har kontaktuppgifter. */
function bestPerson(contacts: (DeskContact & { blocked_reason?: string | null })[], signalPeople: Set<string>, hidden: Set<string>) {
  const ok = contacts.filter((p) => !p.blocked_reason && !hidden.has(p.id));
  const score = (p: DeskContact) => (signalPeople.has(p.id) ? 8 : 0) + (p.phone ? 5 : 0) + (p.title && SENIOR.test(p.title) ? 3 : 0) + (p.email ? 2 : 0) + (p.linkedin_url ? 1 : 0);
  return { best: ok.sort((a, b) => score(b) - score(a))[0] ?? null, count: ok.length };
}

/**
 * Ringlistan: bolag rangordnade på ICP-matchning och hur heta de är (signaler).
 * Prioritet = signalvärme (0–60) + ICP-poäng (0–40). Diskvalificerade bolag tas inte med.
 */
export async function buildCallList(tenantId: string, max = 150, listId: string | null = null): Promise<CallRow[]> {
  const db = createAdminClient();
  const now = Date.now();
  const { data: hiddenRows } = await db.from('call_list_hidden').select('kind, ref_id').eq('tenant_id', tenantId).limit(10000);
  const hiddenCo = new Set((hiddenRows ?? []).filter((h) => h.kind === 'company').map((h) => h.ref_id as string));
  const hiddenPe = new Set((hiddenRows ?? []).filter((h) => h.kind === 'contact').map((h) => h.ref_id as string));
  // Bolag som skickats till en namngiven lista ligger bara där – inte i huvudlistan.
  const { data: itemRows } = await db.from('call_list_items').select('list_id, company_id').eq('tenant_id', tenantId).limit(20000);
  const assigned = new Set((itemRows ?? []).map((i) => i.company_id as string));
  const mine = listId ? new Set((itemRows ?? []).filter((i) => i.list_id === listId).map((i) => i.company_id as string)) : null;
  const { companies, events } = await loadDeskData(db, tenantId, 60);
  const groups = buildGroups(companies, events, now).filter((g) => g.active.length && (mine ? mine.has(g.c.id) : true));
  const inDesk = new Set(groups.map((g) => g.c.id));

  // Huvudlistan: bolag utan aktiva signaler men med bra ICP-matchning (A/B) kommer med längre ned.
  // Namngiven lista: alla bolag i listan, även de utan signaler.
  const COLS_SEL = 'id, name, domain, description, owner_email, industry, employees, icp_fit, fit_grade, fit_score, fit_summary, fit_disqualified, quarantined_at, quarantine_reason, contacts(id, full_name, title, email, phone, linkedin_url, phone_lookup_status, phone_lookup_at)';
  let fits: unknown[] = [];
  if (mine) {
    const rest = [...mine].filter((id) => !inDesk.has(id));
    for (let k = 0; k < rest.length; k += 200) {
      const { data } = await db.from('companies').select(COLS_SEL).eq('tenant_id', tenantId).in('id', rest.slice(k, k + 200));
      fits.push(...(data ?? []));
    }
  } else {
    const { data } = await db.from('companies').select(COLS_SEL)
      .eq('tenant_id', tenantId).in('fit_grade', ['A', 'B']).order('fit_score', { ascending: false, nullsFirst: false }).limit(300);
    fits = data ?? [];
  }
  const extra = (fits as (DeskCompany & { description?: string | null })[]).filter((c) => !inDesk.has(c.id));
  if (extra.length) {
    const match = blockMatcher(await listBlocklist(tenantId));
    for (const c of extra) markBlocked(c.contacts ?? [], match, c.name, c.id);
  }
  const all: Group[] = [...groups, ...extra.map((c) => ({ c, all: [], active: [], score: 0 }))];

  const rows = all.filter((g) => !hiddenCo.has(g.c.id) && (mine ? true : !g.c.fit_disqualified && !assigned.has(g.c.id))).map((g) => {
    const c = g.c as DeskCompany & { description?: string | null };
    const heatPart = Math.min(g.score, 30) / 30 * 60;
    const fitPart = (c.fit_score ?? (c.fit_grade ? 50 : 35)) * 0.4;
    const signalPeople = new Set(g.active.map((e) => e.contact_id).filter(Boolean) as string[]);
    const { best: p, count } = bestPerson((c.contacts ?? []) as any, signalPeople, hiddenPe);
    const sig = g.active.slice(0, 2).map((e) => `${e.title}${e.summary ? ` – ${cut(e.summary, 140)}` : ''} (${date(e.occurred_at)})`);
    const why = c.fit_summary ? cut(c.fit_summary, 220) : c.description ? cut(c.description, 160) : '';
    const observation = [sig.length ? `Signal: ${sig.join(' · ')}` : '', why ? `Fit: ${why}` : ''].filter(Boolean).join('\n');
    return {
      company_id: c.id, contact_id: p?.id ?? null, phone_status: (p as any)?.phone_lookup_status ?? null, phone_at: (p as any)?.phone_lookup_at ?? null,
      other_people: Math.max(0, count - 1),
      rank: 0, company: c.name, domain: c.domain, person: p?.full_name ?? null, title: p?.title ?? null, observation,
      phone: p?.phone ?? null, email: p?.email ?? null, linkedin: p?.linkedin_url ?? null,
      fit: c.fit_grade ? `${c.fit_grade}${c.fit_score != null ? ` (${c.fit_score})` : ''}` : null,
      heat: g.active.length ? HEAT_LABEL[heat(g.score)] : 'No signal', priority: Math.round(heatPart + fitPart),
    } satisfies CallRow;
  });
  rows.sort((a, b) => b.priority - a.priority);
  return rows.slice(0, mine ? 1000 : max).map((r, i) => ({ ...r, rank: i + 1 }));
}

const COLS: [keyof CallRow, string][] = [
  ['rank', 'Rank'], ['company', 'Company'], ['domain', 'Domain'], ['person', 'Person'], ['title', 'Title'], ['observation', 'Observation'],
  ['phone', 'Phone'], ['email', 'Email'], ['linkedin', 'LinkedIn URL'], ['fit', 'ICP fit'], ['heat', 'Heat'], ['priority', 'Priority'],
];
export function callListCsv(rows: CallRow[]) {
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + [COLS.map(([, h]) => h).join(','), ...rows.map((r) => COLS.map(([k]) => esc(r[k])).join(','))].join('\r\n') + '\r\n';
}

/** Tar bort ett bolag eller en person från ringlistan (datan i playdesc ligger kvar). */
export async function hideOnCallList(tenantId: string, kind: 'company' | 'contact', refId: string) {
  const db = createAdminClient();
  if (kind === 'company') await db.from('call_list_items').delete().eq('tenant_id', tenantId).eq('company_id', refId);
  const table = kind === 'company' ? 'companies' : 'contacts';
  const { data } = await db.from(table).select('id').eq('id', refId).eq('tenant_id', tenantId).maybeSingle();
  if (!data) return { error: 'Not found.' };
  const { error } = await db.from('call_list_hidden').upsert({ tenant_id: tenantId, kind, ref_id: refId }, { onConflict: 'tenant_id,kind,ref_id' });
  return error ? { error: error.message } : { ok: true };
}

export async function countHidden(tenantId: string) {
  const { count } = await createAdminClient().from('call_list_hidden').select('ref_id', { count: 'exact', head: true }).eq('tenant_id', tenantId);
  return count ?? 0;
}

export async function restoreHidden(tenantId: string) {
  await createAdminClient().from('call_list_hidden').delete().eq('tenant_id', tenantId);
}
