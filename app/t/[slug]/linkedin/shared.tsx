import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

export const LI_STATUS: Record<string, { label: string; color: string; bg: string }> = {
  queued: { label: 'In queue', color: '#0a66c2', bg: '#e8f1fb' },
  invite_pending: { label: 'Request sent', color: '#92400e', bg: '#fef3c7' },
  connected: { label: 'Connected', color: '#0a66c2', bg: '#dbeafe' },
  message_scheduled: { label: 'Message scheduled', color: '#5b21b6', bg: '#ede9fe' },
  sending: { label: 'Sending', color: '#5b21b6', bg: '#ede9fe' },
  message_sent: { label: 'Message sent', color: '#166534', bg: '#dcfce7' },
  expired: { label: 'Not accepted (30 days)', color: '#475569', bg: '#f1f5f9' },
  cancelled: { label: 'Cancelled', color: '#475569', bg: '#f1f5f9' },
  failed: { label: 'Failed', color: '#991b1b', bg: '#fee2e2' },
};

export function StatusChip({ status }: { status: string }) {
  const s = LI_STATUS[status] ?? { label: status, color: '#475569', bg: '#f1f5f9' };
  return <span className="chip" style={{ background: s.bg, color: s.color, whiteSpace: 'nowrap' }}>{s.label}</span>;
}

export const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');

/** Antal utskick per status för kunden. */
export async function outreachCounts(tenantId: string) {
  const db = createAdminClient();
  const statuses = Object.keys(LI_STATUS);
  const counts = await Promise.all(statuses.map((s) =>
    db.from('linkedin_outreach').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('status', s).then((r) => r.count ?? 0)));
  return Object.fromEntries(statuses.map((s, i) => [s, counts[i]])) as Record<string, number>;
}

export const LI_CSS = `
.li-top { display: flex; align-items: center; gap: 8px; }
.li-top .li-logo { width: 22px; height: 22px; border-radius: 5px; background: #0a66c2; color: #fff; display: grid; place-items: center; font-size: 12px; font-weight: 800; font-family: Arial, sans-serif; }
.li-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.li-kpi { border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; display: grid; gap: 2px; text-decoration: none; color: inherit; }
.li-kpi:hover { border-color: #0a66c2; }
.li-kpi b { font-size: 22px; }
.li-kpi span { font-size: 12px; color: var(--muted); }
.li-profile { display: flex; gap: 14px; align-items: center; }
.li-profile img, .li-avatar { width: 56px; height: 56px; border-radius: 50%; object-fit: cover; background: #dbeafe; color: #0a66c2; display: grid; place-items: center; font-weight: 700; font-size: 20px; flex: none; }
.li-filters { display: flex; gap: 6px; flex-wrap: wrap; }
.li-filters a { padding: 4px 10px; border: 1px solid var(--line); border-radius: 999px; font-size: 13px; text-decoration: none; color: var(--ink); }
.li-filters a[aria-current="page"] { background: #0a66c2; border-color: #0a66c2; color: #fff; }
`;
