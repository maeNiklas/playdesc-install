/** Arbetstid för utskick: mån–fre 08:30–17:00 svensk tid. Används både på servern och i webbläsaren. */
export const WORK_TZ = 'Europe/Stockholm';
export const WORK_START = { h: 8, m: 30 };
export const WORK_END = { h: 17, m: 0 };
export const WORK_HOURS_LABEL = 'weekdays 08:30–17:00 Swedish time';

type Local = { y: number; mo: number; d: number; h: number; mi: number; wd: number };

function local(date: Date): Local {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: WORK_TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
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

const isWeekday = (wd: number) => wd >= 1 && wd <= 5;

export function isWorkingTime(now = new Date()) {
  const l = local(now);
  const mins = l.h * 60 + l.mi;
  return isWeekday(l.wd) && mins >= WORK_START.h * 60 + WORK_START.m && mins < WORK_END.h * 60 + WORK_END.m;
}

/** 08:30 på första arbetsdagen från och med (lokal) dag y-mo-d + offset dagar. */
function startOfWorkday(y: number, mo: number, d: number, offset: number): Date {
  for (let k = 0; k < 14; k++) {
    const probe = zoned(y, mo, d + offset + k, 12, 0); // mitt på dagen = säker datumrad
    const l = local(probe);
    if (isWeekday(l.wd)) return zoned(l.y, l.mo, l.d, WORK_START.h, WORK_START.m);
  }
  return zoned(y, mo, d + offset, WORK_START.h, WORK_START.m);
}

/** När ett mejl som aktiveras nu får skickas: direkt under arbetstid, annars 08:30 nästa arbetsdag. */
export function nextSendTime(now = new Date()): Date {
  if (isWorkingTime(now)) return now;
  const l = local(now);
  const beforeStart = isWeekday(l.wd) && l.h * 60 + l.mi < WORK_START.h * 60 + WORK_START.m;
  return startOfWorkday(l.y, l.mo, l.d, beforeStart ? 0 : 1);
}

/** Uppföljning "dag N": 08:30 svensk tid N dagar efter basdagen; hamnar den på en helg flyttas den till måndag. */
export function followUpTime(days: number, base = new Date()): Date {
  const l = local(base);
  return startOfWorkday(l.y, l.mo, l.d, Math.max(1, Math.round(days)));
}

/** LinkedIn följer inte arbetstid: "dag 0" = direkt, annars samma klockslag N dagar senare. */
export function linkedInSendTime(days: number, base = new Date()): Date {
  return new Date(base.getTime() + Math.max(0, Math.round(days)) * 86_400_000);
}

/** Datum och klockslag i svensk tid, t.ex. "mån 8 dec 09:15". */
export const swedishTime = (d: Date | string) => new Date(d).toLocaleString('sv-SE', { timeZone: WORK_TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
