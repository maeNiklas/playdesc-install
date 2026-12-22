/** Svenska helgdagar och de aftnar som i praktiken är lediga. Räknas ut per år, inget behöver uppdateras. Används på server och klient. */
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const wd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/** Påskdagen (gregorianska kalendern) som dag räknat från 1 mars. */
function easter(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return (Math.floor(n / 31) === 4 ? 31 : 0) + (n % 31) + 1;
}
/** Första dagen med veckodag w från och med m/d. */
const firstWd = (y: number, m: number, d: number, w: number) => iso(y, m, d + ((w - wd(y, m, d) + 7) % 7));

export const HOLIDAYS: { key: string; name: string; date: (y: number) => string }[] = [
  { key: 'nyarsdagen', name: 'Nyårsdagen', date: (y) => iso(y, 1, 1) },
  { key: 'trettondagen', name: 'Trettondedag jul', date: (y) => iso(y, 1, 6) },
  { key: 'langfredagen', name: 'Långfredagen', date: (y) => iso(y, 3, easter(y) - 2) },
  { key: 'paskafton', name: 'Påskafton', date: (y) => iso(y, 3, easter(y) - 1) },
  { key: 'paskdagen', name: 'Påskdagen', date: (y) => iso(y, 3, easter(y)) },
  { key: 'annandag_pask', name: 'Annandag påsk', date: (y) => iso(y, 3, easter(y) + 1) },
  { key: 'forsta_maj', name: 'Första maj', date: (y) => iso(y, 5, 1) },
  { key: 'kristi_himmelsfard', name: 'Kristi himmelsfärdsdag', date: (y) => iso(y, 3, easter(y) + 39) },
  { key: 'pingstdagen', name: 'Pingstdagen', date: (y) => iso(y, 3, easter(y) + 49) },
  { key: 'nationaldagen', name: 'Nationaldagen', date: (y) => iso(y, 6, 6) },
  { key: 'midsommarafton', name: 'Midsommarafton', date: (y) => firstWd(y, 6, 19, 5) },
  { key: 'midsommardagen', name: 'Midsommardagen', date: (y) => firstWd(y, 6, 20, 6) },
  { key: 'alla_helgons', name: 'Alla helgons dag', date: (y) => firstWd(y, 10, 31, 6) },
  { key: 'julafton', name: 'Julafton', date: (y) => iso(y, 12, 24) },
  { key: 'juldagen', name: 'Juldagen', date: (y) => iso(y, 12, 25) },
  { key: 'annandag_jul', name: 'Annandag jul', date: (y) => iso(y, 12, 26) },
  { key: 'nyarsafton', name: 'Nyårsafton', date: (y) => iso(y, 12, 31) },
];

/** Nästa gång helgdagen infaller, från och med today (YYYY-MM-DD). */
export function nextHoliday(h: (typeof HOLIDAYS)[number], today: string) {
  const y = +today.slice(0, 4), d = h.date(y);
  return d >= today ? d : h.date(y + 1);
}

export type DayOff = { id: string; from: string; to: string; label: string | null };

/** Alla stoppdagar som datum → namn, för året före till två år framåt. */
export function offDates(holidays: string[], custom: DayOff[], year: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of HOLIDAYS) if (holidays.includes(h.key)) for (let y = year - 1; y <= year + 2; y++) out[h.date(y)] = h.name;
  for (const c of custom) {
    for (let t = Date.parse(c.from), end = Date.parse(c.to), n = 0; t <= end && n <= 366; t += 86_400_000, n++) out[new Date(t).toISOString().slice(0, 10)] = c.label || 'day off';
  }
  return out;
}
