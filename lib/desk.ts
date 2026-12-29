import { companyScore, recencyFactor, TYPE_LABELS, type EventType } from './scoring.ts';

export const DAY = 86_400_000;
export const SOURCE_LABELS: Record<string, string> = {
  clay: 'Clay', hubspot: 'HubSpot', api: 'API', manual: 'Manual', news: 'News', ai_research: 'AI research',
};
export const STATUS_LABELS: Record<string, string> = { handled: 'Handled', emailed: 'Emailed', called: 'Called', snoozed: 'Snoozed', dismissed: 'Dismissed' };
export const TYPE_COLOR: Record<string, string> = {
  funding: '#16a34a', leadership_change: '#7c3aed', hiring: '#d97706', acquisition: '#dc2626', expansion: '#2563eb',
  product_launch: '#0891b2', web_visit: '#db2777', research_insight: '#64748b', crm_activity: '#64748b', news: '#94a3b8', other: '#94a3b8',
};
export const HEAT_COLOR = { hot: '#e5484d', warm: '#f59e0b', cool: '#3b82f6' } as const;
export const HEAT_LABEL = { hot: 'Hot', warm: 'Warm', cool: 'Cool' } as const;
export type Heat = keyof typeof HEAT_COLOR;
export const heat = (s: number): Heat => (s >= 12 ? 'hot' : s >= 5 ? 'warm' : 'cool');
export { TYPE_LABELS, recencyFactor };

export type DeskContact = {
  id: string; full_name: string; title: string | null; email: string | null; phone: string | null; linkedin_url: string | null;
  email_language?: string | null; email_sequence_steps?: number | null;
  email_lookup_status?: string | null; email_lookup_at?: string | null;
  linkedin_lookup_status?: string | null; linkedin_lookup_at?: string | null;
  blocked_reason?: string | null;
};
export type DeskCompany = {
  id: string; name: string; domain: string | null; owner_email: string | null; industry: string | null;
  employees: number | null; icp_fit: number; fit_grade?: string | null; fit_score?: number | null; fit_summary?: string | null; fit_disqualified?: boolean | null; quarantined_at?: string | null; quarantine_reason?: string | null; quarantined_by?: string | null; hyperfocus_at?: string | null; crm_id?: string | null; crm_url?: string | null; people_lookup_status?: string | null; people_lookup_at?: string | null; contacts: DeskContact[]; activities?: import('../app/components/ActivityList').ActivityView[];
};
export type DeskEvent = {
  id: string; company_id: string; source: string; type: EventType; title: string; summary: string | null; url: string | null;
  details?: Record<string, unknown> | null; subject?: 'company' | 'contact' | null;
  occurred_at: string; base_score: number; status: string; snoozed_until: string | null; handled_at: string | null; slack_sent_at?: string | null;
  contact_id?: string | null; relevance?: string | null;
};
export type Group = { c: DeskCompany; all: DeskEvent[]; active: DeskEvent[]; score: number };

export function isActive(e: DeskEvent, now: number) {
  if (e.status === 'new' || e.status === 'seen') return true;
  return e.status === 'snoozed' && !!e.snoozed_until && new Date(e.snoozed_until).getTime() <= now;
}

export function buildGroups(companies: DeskCompany[], events: DeskEvent[], now: number): Group[] {
  const byId = new Map(companies.map((c) => [c.id, c]));
  const groups = new Map<string, Group>();
  for (const e of events) {
    const c = byId.get(e.company_id);
    if (!c) continue;
    if (!groups.has(c.id)) groups.set(c.id, { c, all: [], active: [], score: 0 });
    const g = groups.get(c.id)!;
    g.all.push(e);
    if (isActive(e, now)) g.active.push(e);
  }
  const out = [...groups.values()];
  for (const g of out) {
    g.all.sort((a, b) => +new Date(b.occurred_at) - +new Date(a.occurred_at));
    g.active.sort((a, b) => +new Date(b.occurred_at) - +new Date(a.occurred_at));
    g.score = companyScore(g.active, Number(g.c.icp_fit ?? 1), new Date(now));
  }
  return out;
}

const rtf = typeof Intl !== 'undefined' ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;
export function ago(iso: string, now = Date.now()) {
  const diff = (new Date(iso).getTime() - now) / 1000;
  const a = Math.abs(diff);
  if (!rtf) return '';
  if (a < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (a < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return rtf.format(Math.round(diff / (86400 * 30)), 'month');
}
export function colorFor(name: string) {
  const colors = ['#e5484d', '#f59e0b', '#22a06b', '#2563eb', '#8b5cf6', '#0891b2', '#db2777', '#4b5563'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return colors[h % colors.length];
}
