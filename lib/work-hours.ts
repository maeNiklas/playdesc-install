/**
 * Tider för utskick (svensk tid). Standard: mån–fre 08:30–17:00. Kunden kan ändra dagar och tider under
 * Settings → Sending; skicka då in kundens SendHours. Används både på servern och i webbläsaren.
 */
export const WORK_TZ = 'Europe/Stockholm';
/** off = stoppdagar (YYYY-MM-DD, svensk tid → namn) då inget alls skickas. */
export type SendHours = { days: number[]; start: number; end: number; off?: Record<string, string> };
export const DEFAULT_HOURS: SendHours = { days: [1, 2, 3, 4, 5], start: 510, end: 1020 };
export const WORK_START = { h: 8, m: 30 };
export const WORK_END = { h: 17, m: 0 };

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/** T.ex. "weekdays 08:30–17:00 Swedish time" eller "Mon, Wed, Fri 09:00–15:00 Swedish time". */
export function daysLabel(days: number[]) {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return 'every day';
  if (d.join() === '1,2,3,4,5') return 'weekdays';
  if (d.join() === '0,6') return 'weekends';
  return [...d.filter((x) => x !== 0), ...d.filter((x) => x === 0)].map((x) => DAY_SHORT[x]).join(', ');
}
export const hoursLabel = (h: SendHours = DEFAULT_HOURS) => `${daysLabel(h.days)} ${hhmm(h.start)}–${hhmm(h.end)} Swedish time${h.off && Object.keys(h.off).length ? ', never on days off' : ''}`;
export const WORK_HOURS_LABEL = hoursLabel(DEFAULT_HOURS);

type Local = { y: number; mo: number; d: number; h: number; mi: number; wd: number };

function local(date: Date): Local {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: WORK_TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  const wd = DAY_SHORT.indexOf(get('weekday'));
  return { y: +get('year'), mo: +get('month'), d: +get('day'), h: +get('hour') % 24, mi: +get('minute'), wd };
}

/** UTC-tidpunkt för en lokal (svensk) kalendertid – hanterar sommartid. */
function zoned(y: number, mo: number, d: number, h: number, mi: number): Date {
  let t = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const l = local(new Date(t));
    const diff = Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi) - Date.UTC(y, mo - 1, d, h, mi);
    t -= diff;
  }
  return new Date(t);
}

/** Dagens datum i svensk tid, YYYY-MM-DD. */
export const swedishDate = (d: Date = new Date()) => { const l = local(d); return dateKey(l); };
const dateKey = (l: { y: number; mo: number; d: number }) => `${l.y}-${String(l.mo).padStart(2, '0')}-${String(l.d).padStart(2, '0')}`;
/** Namnet på stoppdagen om dagen är spärrad för utskick, annars null. */
export const dayOffName = (off: Record<string, string> | undefined, d: Date = new Date()): string | null => (off ? off[swedishDate(d)] ?? null : null);
// Så långt framåt letar vi efter en tillåten dag (längsta perioden är ett år).
const MAX_LOOKAHEAD = 800;

/** Samma klockslag, men flyttat till första dagen som inte är en stoppdag. */
export function skipDaysOff(at: Date, off: Record<string, string> | undefined): Date {
  if (!dayOffName(off, at)) return at;
  const l = local(at);
  for (let k = 1; k < MAX_LOOKAHEAD; k++) {
    const t = zoned(l.y, l.mo, l.d + k, l.h, l.mi);
    if (!dayOffName(off, t)) return t;
  }
  return at;
}

const okDay = (h: SendHours, l: Local) => (h.days.length ? h.days : DEFAULT_HOURS.days).includes(l.wd) && !h.off?.[dateKey(l)];

export function isWorkingTime(now = new Date(), h: SendHours = DEFAULT_HOURS) {
  const l = local(now);
  const mins = l.h * 60 + l.mi;
  return okDay(h, l) && mins >= h.start && mins < h.end;
}

/** Fönstrets start på första tillåtna dag från och med (lokal) dag y-mo-d + offset dagar. */
function startOfWorkday(y: number, mo: number, d: number, offset: number, h: SendHours): Date {
  for (let k = 0; k < MAX_LOOKAHEAD; k++) {
    const probe = zoned(y, mo, d + offset + k, 12, 0); // mitt på dagen = säker datumrad
    const l = local(probe);
    if (okDay(h, l)) return zoned(l.y, l.mo, l.d, Math.floor(h.start / 60), h.start % 60);
  }
  return zoned(y, mo, d + offset, Math.floor(h.start / 60), h.start % 60);
}

/** När ett mejl som aktiveras nu får skickas: direkt inom fönstret, annars när fönstret öppnar nästa gång. */
export function nextSendTime(now = new Date(), h: SendHours = DEFAULT_HOURS): Date {
  if (isWorkingTime(now, h)) return now;
  const l = local(now);
  const beforeStart = okDay(h, l) && l.h * 60 + l.mi < h.start;
  return startOfWorkday(l.y, l.mo, l.d, beforeStart ? 0 : 1, h);
}

/** Uppföljning "dag N": fönstrets start N dagar efter basdagen; på en otillåten dag flyttas den till nästa tillåtna. */
export function followUpTime(days: number, base = new Date(), h: SendHours = DEFAULT_HOURS): Date {
  const l = local(base);
  return startOfWorkday(l.y, l.mo, l.d, Math.max(1, Math.round(days)), h);
}

/** Uppföljningarnas tider i en sekvens (dagar efter basen). Två mejl hamnar aldrig på samma dag, även när helger och stoppdagar skjuter fram dem. */
export function sequenceTimes(days: number[], base: Date, h: SendHours = DEFAULT_HOURS): Date[] {
  let prev = base;
  return days.map((d) => {
    let t = followUpTime(d, base, h);
    if (t <= prev) t = followUpTime(1, prev, h);
    prev = t;
    return t;
  });
}

/** LinkedIn-meddelande efter accepterad förfrågan: "dag 0" = direkt, annars samma klockslag N dagar senare. */
export function linkedInSendTime(days: number, base = new Date()): Date {
  return new Date(base.getTime() + Math.max(0, Math.round(days)) * 86_400_000);
}

/** Datum och klockslag i svensk tid, t.ex. "mån 8 dec 09:15". */
export const swedishTime = (d: Date | string) => new Date(d).toLocaleString('sv-SE', { timeZone: WORK_TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
