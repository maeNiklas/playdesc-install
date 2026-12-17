export const EVENT_TYPES = [
  'funding', 'hiring', 'leadership_change', 'expansion', 'acquisition',
  'product_launch', 'news', 'crm_activity', 'web_visit', 'research_insight', 'other',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_SOURCES = ['clay', 'hubspot', 'api', 'manual', 'news', 'ai_research'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

export const TYPE_LABELS: Record<EventType, string> = {
  funding: 'Funding',
  hiring: 'Hiring',
  leadership_change: 'Leadership change',
  expansion: 'Expansion',
  acquisition: 'Acquisition',
  product_launch: 'Product launch',
  news: 'News',
  crm_activity: 'CRM activity',
  web_visit: 'Website visit',
  research_insight: 'Research insight',
  other: 'Other',
};

export const TYPE_WEIGHTS: Record<EventType, number> = {
  funding: 9, leadership_change: 8, hiring: 7, acquisition: 7, expansion: 6, web_visit: 6,
  product_launch: 5, research_insight: 5, crm_activity: 4, news: 3, other: 2,
};

const SOURCE_FACTOR: Record<EventSource, number> = {
  clay: 1.0, hubspot: 1.0, manual: 1.1, api: 1.0, news: 0.9, ai_research: 0.85,
};

export function baseScore(type: EventType, source: EventSource): number {
  return Math.round(TYPE_WEIGHTS[type] * SOURCE_FACTOR[source] * 10) / 10;
}

/** Recency: halves every 7 days. */
export function recencyFactor(occurredAt: Date, now = new Date()): number {
  const days = Math.max(0, (now.getTime() - occurredAt.getTime()) / 86_400_000);
  return Math.pow(0.5, days / 7);
}

export type ScorableEvent = { base_score: number; occurred_at: string; type: EventType; status: string };

/** Company score = sum(event score × recency) × ICP fit × bonus for multiple signal types. Dismissed events don't count. */
export function companyScore(events: ScorableEvent[], icpFit = 1, now = new Date()): number {
  const active = events.filter((e) => e.status !== 'dismissed');
  if (active.length === 0) return 0;
  const sum = active.reduce((s, e) => s + e.base_score * recencyFactor(new Date(e.occurred_at), now), 0);
  const distinctTypes = new Set(active.map((e) => e.type)).size;
  const multiSignalBonus = 1 + Math.min(distinctTypes - 1, 3) * 0.15;
  return Math.round(sum * icpFit * multiSignalBonus * 10) / 10;
}
