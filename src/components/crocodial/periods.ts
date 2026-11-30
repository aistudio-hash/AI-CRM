/**
 * The period buttons of the Crocodial panels (personal and team): one list, so both offer the same choices. Days are India calendar days
 * (YYYY-MM-DD, as the panels always used); the database counts them in the Crocodial account's time zone, both ends included.
 * "This week" starts on Monday and "This month" on the 1st; both end today.
 */
const IST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Today in India as a UTC-midnight date (so day arithmetic never crosses a time zone). */
const istDay = (now: Date) => new Date(`${IST.format(now)}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const minus = (d: Date, n: number) => new Date(d.getTime() - n * 86_400_000);

export interface CrocPeriod { id: string; label: string; range: (now: Date) => [string, string] }

export const CROC_PERIODS: CrocPeriod[] = [
  { id: 'today', label: 'Today', range: now => { const t = istDay(now); return [iso(t), iso(t)]; } },
  { id: 'yesterday', label: 'Yesterday', range: now => { const y = minus(istDay(now), 1); return [iso(y), iso(y)]; } },
  { id: 'week', label: 'This week', range: now => { const t = istDay(now); return [iso(minus(t, (t.getUTCDay() + 6) % 7)), iso(t)]; } },
  { id: 'month', label: 'This month', range: now => { const t = istDay(now); return [`${iso(t).slice(0, 8)}01`, iso(t)]; } },
  { id: '7', label: 'Last 7 days', range: now => { const t = istDay(now); return [iso(minus(t, 6)), iso(t)]; } },
  { id: '30', label: 'Last 30 days', range: now => { const t = istDay(now); return [iso(minus(t, 29)), iso(t)]; } },
  { id: '90', label: 'Last 90 days', range: now => { const t = istDay(now); return [iso(minus(t, 89)), iso(t)]; } }
];
export const periodRange = (id: string, now = new Date()): [string, string] => (CROC_PERIODS.find(p => p.id === id) ?? CROC_PERIODS[4]).range(now);
