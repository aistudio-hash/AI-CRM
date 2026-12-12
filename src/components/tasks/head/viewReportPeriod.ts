import { officeToday } from '../../../lib/officeTime';

/** The periods of the View Report window: the Task Reports ones (Last 7 Days, Last 30 Days, All Time) plus Today and a custom range. */
export type ReportPeriod = 'today' | 'week' | 'month' | 'all' | 'custom';

/** YYYY-MM-DD shifted by whole days (calendar arithmetic in UTC: no daylight-saving or browser-zone surprises). */
export const shiftDay = (day: string, days: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The date range a period stands for in office time (the same "today" as the daily report form): the last 7 / 30 days include today; all time has no bounds. */
export function periodRange(period: Exclude<ReportPeriod, 'custom'>, today: string = officeToday()): { from?: string; to?: string } {
  if (period === 'today') return { from: today, to: today };
  if (period === 'week') return { from: shiftDay(today, -6), to: today };
  if (period === 'month') return { from: shiftDay(today, -29), to: today };
  return {};
}
