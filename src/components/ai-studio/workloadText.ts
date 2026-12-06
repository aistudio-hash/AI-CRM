import type { AiStudioCapacity, AiStudioCapacityPerson, AiStudioLoad } from '../../../shared/contracts';

/**
 * Phase 4c (20270414001100): the words of the workload card. The numbers are the database's (ai_studio_capacity); this only says them.
 * The load is never judged from task counts: with fewer than 70% of the tasks due estimated it says so instead.
 */
export const WORKLOAD_WINDOWS = [
  { key: '1W', label: 'Next 7 days', days: 6 },
  { key: '2W', label: 'Next 2 weeks', days: 13 },
  { key: '4W', label: 'Next 4 weeks', days: 27 },
  { key: '8W', label: 'Next 8 weeks', days: 55 }
] as const;
export type WorkloadWindowKey = (typeof WORKLOAD_WINDOWS)[number]['key'];

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** the window of a choice, from `today` (YYYY-MM-DD, India time: the caller passes it) */
export function workloadWindow(key: WorkloadWindowKey, today: string): { from: string; to: string } {
  const w = WORKLOAD_WINDOWS.find(x => x.key === key) ?? WORKLOAD_WINDOWS[1];
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + w.days);
  return { from: today, to: ymd(d) };
}

/** today in India (the office's day), as YYYY-MM-DD */
export function indiaToday(now: Date = new Date()): string {
  return ymd(new Date(now.getTime() + 330 * 60000));
}

export const LOAD_LABEL: Record<AiStudioLoad, string> = {
  NONE: 'Nothing due',
  UNKNOWN: 'Not enough estimates',
  OK: 'Fits',
  MAYBE_OVER: 'May be over',
  OVER: 'Over capacity'
};
export const LOAD_TONE: Record<AiStudioLoad, string> = {
  NONE: 'border-slate-200 bg-slate-50 text-slate-600',
  UNKNOWN: 'border-amber-200 bg-amber-50 text-amber-800',
  OK: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  MAYBE_OVER: 'border-amber-300 bg-amber-100 text-amber-900',
  OVER: 'border-rose-200 bg-rose-50 text-rose-800'
};

export const hours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const days = (n: number) => (n === 0.5 ? 'half a day' : plural(n, 'day'));

/** why the load reads as it does, in one sentence */
export function loadReason(p: AiStudioCapacityPerson): string {
  switch (p.load) {
    case 'NONE': return 'No open task of theirs is due in this window.';
    case 'UNKNOWN':
      return `Only ${p.estimatedShare ?? 0}% of the ${plural(p.dueInWindow, 'task')} due carry an estimate (70% are needed to judge the load).`;
    case 'OVER': return `${hours(p.effortHours)} of estimated work is due, more than the ${hours(p.capacityHours)} available.`;
    case 'MAYBE_OVER':
      return `${hours(p.effortHours)} estimated fits, but with the ${plural(p.unestimated, 'task')} without an estimate it could be ${hours(p.effortHighHours)}: more than the ${hours(p.capacityHours)} available.`;
    case 'OK':
      return p.unestimated > 0
        ? `${hours(p.effortHours)} to ${hours(p.effortHighHours)} of work is due, within the ${hours(p.capacityHours)} available.`
        : `${hours(p.effortHours)} of work is due, within the ${hours(p.capacityHours)} available.`;
  }
}

/** the effort due, as a range when some tasks have no estimate */
export function effortText(p: AiStudioCapacityPerson): string {
  if (p.dueInWindow === 0) return 'Nothing due';
  const range = p.effortHighHours > p.effortHours ? `${hours(p.effortHours)} to ${hours(p.effortHighHours)}` : hours(p.effortHours);
  return p.unestimated > 0 ? `${range} (${plural(p.unestimated, 'task')} without an estimate)` : range;
}

/** the capacity of the window: working days left, leave, hours */
export function capacityText(p: AiStudioCapacityPerson, hoursPerDay: number): string {
  const leave = p.leaveDays > 0 ? `, ${days(p.leaveDays)} on leave` : '';
  return `${hours(p.capacityHours)}: ${plural(p.workingDays, 'working day')} left${leave}, ${hours(hoursPerDay)} a day`;
}

/** the counts of open work, in a few words */
export function openFacts(p: AiStudioCapacityPerson): string[] {
  const f = [plural(p.open, 'open task')];
  if (p.overdue) f.push(`${p.overdue} overdue`);
  if (p.blocked) f.push(`${p.blocked} blocked`);
  if (p.onHold) f.push(`${p.onHold} on hold`);
  if (p.undated) f.push(`${p.undated} without a due date`);
  return f;
}

/** a line over the list: how many are over, may be over, cannot be judged */
export function workloadSummary(c: AiStudioCapacity): string {
  const n = (l: AiStudioLoad) => c.people.filter(p => p.load === l).length;
  if (c.people.length === 0) return 'Nobody to show.';
  const parts: string[] = [];
  if (n('OVER')) parts.push(`${n('OVER')} over capacity`);
  if (n('MAYBE_OVER')) parts.push(`${n('MAYBE_OVER')} may be over`);
  if (n('UNKNOWN')) parts.push(`${n('UNKNOWN')} without enough estimates`);
  return parts.length ? `${plural(c.people.length, 'person', 'people')}: ${parts.join(', ')}.` : `${plural(c.people.length, 'person', 'people')}: nobody is over capacity.`;
}

export const isCapacity = (v: unknown): v is AiStudioCapacity =>
  !!v && typeof v === 'object' && Array.isArray((v as AiStudioCapacity).people) && typeof (v as AiStudioCapacity).hoursPerDay === 'number';
