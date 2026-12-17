import { z } from 'zod';
import { EVENT_SOURCES, EVENT_TYPES, type EventSource, type EventType } from './scoring.ts';

export function normalizeDomain(input?: string | null): string | null {
  if (!input) return null;
  let d = input.trim().toLowerCase();
  if (!d) return null;
  d = d.replace(/^https?:\/\//, '').replace(/^www\./, '');
  d = d.split('/')[0].split('?')[0].split('#')[0];
  return d.includes('.') ? d : null;
}

const optStr = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().optional());

export const CompanySchema = z.object({
    name: z.string().min(1),
    domain: optStr,
    hubspot_company_id: optStr,
    owner_email: optStr,
    industry: optStr,
    employees: z.coerce.number().int().optional(),
    linkedin_url: optStr,
    icp_fit: z.coerce.number().min(0).max(2).optional(),
    country: optStr,
    description: optStr,
});

export const ContactSchema = z.object({
  full_name: z.string().min(1),
  title: optStr,
  email: optStr,
  phone: optStr,
  linkedin_url: optStr,
});

export const GenericEventSchema = z.object({
  company: CompanySchema,
  contact: ContactSchema.optional(),
  event: z.object({
    type: z.enum(EVENT_TYPES).default('other'),
    title: z.string().min(1),
    summary: optStr,
    url: optStr,
    occurred_at: optStr,
    source: z.enum(EVENT_SOURCES).optional(),
    relevance: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.enum(['strong', 'medium', 'weak']).optional()),
  }),
});
export type GenericEvent = z.infer<typeof GenericEventSchema>;

export type NormalizedEvent = GenericEvent & {
  source: EventSource; raw: unknown;
  /** Vad signalen gäller: bolaget eller personen. auto = avgörs av typ och om en person finns. */
  about?: 'auto' | 'company' | 'contact';
  /** Extra, strukturerad information om signalen (visas formaterad). */
  details?: Record<string, unknown> | null;
  /** Inget bolag angavs – bolaget hittas via personens e-post/LinkedIn. */
  company_unknown?: boolean;
  /** Bolaget är redan känt (t.ex. Signal Sourcing): signalen kopplas direkt till det, ingen matchning. */
  company_id?: string;
};

/** Maps free-text signal names (English or Swedish) to our types */
export function guessType(text?: string | null): EventType {
  const t = (text ?? '').toLowerCase();
  if (!t) return 'other';
  if ((EVENT_TYPES as readonly string[]).includes(t)) return t as EventType;
  if (/fund|raise|kapital|investering|nyemission|series|round/.test(t)) return 'funding';
  if (/ceo|cfo|cro|cmo|vd|chef|head of|vp|leadership|ledning|tillträd|new role|job change/.test(t)) return 'leadership_change';
  if (/hir|rekryt|job post|anställ|tjänst|opening/.test(t)) return 'hiring';
  if (/acqui|förvärv|köper|merger|uppköp/.test(t)) return 'acquisition';
  if (/expan|etabler|new office|nytt kontor|new market|ny marknad/.test(t)) return 'expansion';
  if (/launch|lanser|release/.test(t)) return 'product_launch';
  if (/visit|besök|pageview/.test(t)) return 'web_visit';
  if (/news|nyhet|press/.test(t)) return 'news';
  return 'other';
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Gör om nästlade objekt ({ company: {...}, contact: {...}, signal: {...} }) till platta fält (company_name …). */
function flattenNested(body: Record<string, any>): Record<string, any> {
  const flat: Record<string, any> = { ...body };
  const put = (k: string, v: unknown) => { if (v !== undefined && v !== null && v !== '' && typeof v !== 'object' && flat[k] === undefined) flat[k] = v; };
  if (isObj(body.company)) {
    const c = body.company;
    delete flat.company;
    put('company_name', c.name ?? c.company_name);
    put('company_domain', c.domain ?? c.website);
    put('company_country', c.country);
    put('company_description', c.description);
    put('company_linkedin', c.linkedin_url ?? c.linkedin);
    for (const k of ['industry', 'employees', 'owner_email', 'hubspot_company_id', 'icp_fit']) put(k, c[k]);
  }
  const person = isObj(body.contact) ? body.contact : isObj(body.person) ? body.person : null;
  if (person) {
    delete flat.contact; delete flat.person;
    put('contact_name', person.full_name ?? person.name ?? ([person.first_name, person.last_name].filter(Boolean).join(' ') || undefined));
    put('contact_title', person.title ?? person.job_title);
    put('contact_email', person.email);
    put('contact_mobile', person.mobile ?? person.phone);
    put('contact_linkedin', person.linkedin_url ?? person.linkedin);
  }
  const sig = isObj(body.signal) ? body.signal : isObj(body.event) ? body.event : null;
  if (sig) {
    delete flat.signal; delete flat.event;
    put('signal_title', sig.title ?? sig.headline);
    put('signal_type', sig.type);
    put('signal_summary', sig.summary ?? sig.description);
    put('signal_url', sig.url ?? sig.source_url);
    put('signal_date', sig.date ?? sig.occurred_at);
    put('signal_relevance', sig.relevance);
  }
  return flat;
}

export function fromClay(body: Record<string, any>): NormalizedEvent {
  if (body.company && body.event) {
    const parsed = GenericEventSchema.parse(body);
    return { ...parsed, source: 'clay', raw: body };
  }
  body = flattenNested(body);
  // Bara enkla värden (text/tal) – aldrig objekt, som annars blir "[object Object]".
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = body[k];
      if (v === undefined || v === null || v === '' || typeof v === 'object') continue;
      return String(v);
    }
    return undefined;
  };
  const typeText = pick('signal_type', 'type', 'event_type');
  const contactEmail = pick('contact_email', 'email', 'work_email', 'person_email');
  const contactLinkedin = pick('contact_linkedin', 'linkedin_url', 'linkedin_profile', 'person_linkedin');
  const contactName = pick('contact_name', 'full_name', 'person_name') ?? nameFromEmailLocal(contactEmail) ?? linkedinSlugName(contactLinkedin);
  const companyName = pick('company_name', 'company', 'name', 'organization') ?? pick('company_domain', 'domain', 'website');
  const companyUnknown = !companyName && Boolean(contactEmail || contactLinkedin);
  const candidate = {
    company: {
      name: companyName ?? (companyUnknown ? '(unknown)' : ''),
      domain: pick('company_domain', 'domain', 'website'),
      hubspot_company_id: pick('hubspot_company_id', 'hs_object_id'),
      owner_email: pick('owner_email', 'owner'),
      industry: pick('industry'),
      employees: pick('employees', 'employee_count'),
      linkedin_url: pick('company_linkedin', 'company_linkedin_url'),
      icp_fit: pick('icp_fit'),
      country: pick('company_country', 'country'),
      description: pick('company_description', 'company_summary'),
    },
    contact: contactName
      ? {
          full_name: contactName,
          title: pick('contact_title', 'title', 'job_title'),
          email: contactEmail,
          phone: pick('contact_mobile', 'mobile', 'mobile_phone', 'contact_phone', 'phone'),
          linkedin_url: contactLinkedin,
        }
      : undefined,
    event: {
      type: guessType(typeText ?? pick('signal_title', 'title_signal', 'headline', 'signal')),
      title: pick('signal_title', 'title_signal', 'headline', 'signal') ?? typeText ?? 'Signal from Clay',
      summary: pick('signal_summary', 'summary', 'description'),
      relevance: pick('signal_relevance', 'relevance')?.toLowerCase(),
      url: pick('signal_url', 'url', 'source_url'),
      occurred_at: pick('signal_date', 'date', 'occurred_at'),
    },
  };
  const parsed = GenericEventSchema.parse(candidate);
  return { ...parsed, source: 'clay', raw: body, company_unknown: companyUnknown || undefined };
}

function nameFromEmailLocal(email?: string) {
  const local = email?.split('@')[0];
  if (!local) return undefined;
  const parts = local.split(/[._-]+/).filter((p) => p && !/^\d+$/.test(p));
  return parts.length ? parts.map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') : undefined;
}
function linkedinSlugName(url?: string) {
  const slug = url?.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1];
  if (!slug) return undefined;
  const parts = decodeURIComponent(slug).split('-').filter((p) => p && !/\d/.test(p));
  return parts.length ? parts.map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') : undefined;
}

export function dedupeKey(companyKey: string, e: { type: string; url?: string; title: string; occurred_at?: string }): string {
  const day = e.occurred_at ? new Date(e.occurred_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }) : '';
  return e.url ? `${companyKey}|${e.url}` : `${companyKey}|${e.type}|${e.title.trim().toLowerCase()}|${day}`;
}
