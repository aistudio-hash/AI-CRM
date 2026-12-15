/**
 * HR's period choices on the Crocodial Activity page: Daily, Weekly, Monthly (each with Previous / Next, so past days, weeks and months stay one click
 * away) and a Custom range. Days are India calendar days (YYYY-MM-DD) and the arithmetic is on UTC dates, so no time zone can shift a day.
 */
export type PeriodMode = 'day' | 'week' | 'month' | 'custom';
const IST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export const todayIst = (now = new Date()): string => IST.format(now);
const at = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => iso(new Date(at(ymd).getTime() + n * 86_400_000));

/** The range a mode shows around its anchor day: the day; Monday to Sunday; the whole month. */
export function rangeOf(mode: Exclude<PeriodMode, 'custom'>, anchor: string): [string, string] {
  if (mode === 'day') return [anchor, anchor];
  if (mode === 'week') { const monday = addDays(anchor, -((at(anchor).getUTCDay() + 6) % 7)); return [monday, addDays(monday, 6)]; }
  const d = at(anchor);
  return [iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))), iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))];
}
/** The anchor one step back (-1) or forward (+1). */
export function stepAnchor(mode: Exclude<PeriodMode, 'custom'>, anchor: string, dir: -1 | 1): string {
  if (mode === 'day') return addDays(anchor, dir);
  if (mode === 'week') return addDays(anchor, 7 * dir);
  const d = at(anchor);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dir, 1)));
}
