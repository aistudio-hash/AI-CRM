import type { AiStudioMilestoneStatus, AiStudioPlanStats, AiStudioSprint, AiStudioSprintStatus, AiStudioSprintSummary } from '../../../shared/contracts';

/** Phase 4a (20270413000100): the words of the plan screens, kept apart so the unit test reads them without a browser. */
export const MILESTONE_STATUS_LABEL: Record<AiStudioMilestoneStatus, string> = { OPEN: 'Open', DONE: 'Done', CANCELLED: 'Cancelled' };
export const SPRINT_STATUS_LABEL: Record<AiStudioSprintStatus, string> = { PLANNED: 'Planned', ACTIVE: 'Running', CLOSED: 'Closed' };
export const PLAN_STATUS_CLASS: Record<AiStudioMilestoneStatus | AiStudioSprintStatus, string> = {
  OPEN: 'bg-sky-50 text-sky-800 border-sky-200',
  DONE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
  PLANNED: 'bg-slate-50 text-slate-700 border-slate-200',
  ACTIVE: 'bg-blue-50 text-blue-800 border-blue-200',
  CLOSED: 'bg-slate-100 text-slate-600 border-slate-200'
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

/** The progress to show: weighted by estimates when the database says enough tasks carry one, else the average of the tasks. */
export const planProgress = (s: Pick<AiStudioPlanStats, 'progress' | 'hoursProgress'>): { value: number; basis: 'hours' | 'tasks' } =>
  s.hoursProgress != null ? { value: s.hoursProgress, basis: 'hours' } : { value: s.progress, basis: 'tasks' };

/** "3 of 5 tasks done · 1 cancelled · 2 overdue · 2 you cannot open" */
export const planCounts = (s: AiStudioPlanStats): string => {
  if (s.total === 0 && s.cancelled === 0) return 'No task yet';
  const parts = [`${s.done} of ${plural(s.total, 'task')} done`];
  if (s.cancelled) parts.push(`${s.cancelled} cancelled`);
  if (s.overdue) parts.push(`${s.overdue} overdue`);
  if (s.blocked) parts.push(`${s.blocked} blocked`);
  if (s.hidden) parts.push(`${s.hidden} you cannot open`);
  return parts.join(' · ');
};

/** Why the progress is or is not weighted by hours */
export const estimateNote = (s: AiStudioPlanStats): string => {
  if (s.total === 0 || s.estimatedShare == null) return '';
  if (s.hoursProgress != null) return `By estimated hours (${hours(s.doneHours)} of ${hours(s.estimateHours)} done).`;
  return `By task count: only ${s.estimatedShare}% of the tasks have an estimate (70% are needed to weigh by hours).`;
};

/** "12 h committed of 40 h capacity" / "over capacity" */
export const capacityText = (committed: number, capacity: number | null): { text: string; over: boolean } => {
  if (capacity == null) return { text: `${hours(committed)} estimated`, over: false };
  return { text: `${hours(committed)} committed of ${hours(capacity)} capacity`, over: committed > capacity };
};

export const sprintDatesText = (s: Pick<AiStudioSprint, 'startDate' | 'endDate'>, fmt: (iso: string) => string): string =>
  `${fmt(s.startDate)} to ${fmt(s.endDate)}`;

/** "3 days left" / "past its end date" (running sprints only) */
export const sprintTimeText = (s: Pick<AiStudioSprint, 'status' | 'daysLeft' | 'pastEnd'>): string => {
  if (s.status !== 'ACTIVE') return '';
  if (s.pastEnd) return 'Past its end date: close it';
  if (s.daysLeft === 0) return 'Ends today';
  return `${plural(s.daysLeft ?? 0, 'day')} left`;
};

/** The frozen numbers of a closed sprint */
export const sprintSummaryText = (s: AiStudioSprintSummary): string => {
  const parts = [`${s.done} of ${plural(s.total, 'task')} done`];
  if (s.cancelled) parts.push(`${s.cancelled} cancelled`);
  if (s.carried) parts.push(`${s.carried} carried over${s.movedTo ? ` to ${s.movedTo.name}` : ' (in no sprint)'}`);
  if (s.blocked) parts.push(`${s.blocked} blocked at the close`);
  parts.push(`${hours(s.doneHours)} of ${hours(s.committedHours)} estimated done`);
  if (s.capacityHours != null) parts.push(`capacity ${hours(s.capacityHours)}`);
  return parts.join(' · ');
};

/** The days between two YYYY-MM-DD dates, or null */
export const daysBetween = (from: string, to: string): number | null => {
  const a = Date.parse(`${from}T00:00:00Z`), b = Date.parse(`${to}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? null : Math.round((b - a) / 86_400_000);
};

/** A new sprint starts the day after the last one ends (or today) and lasts two weeks */
export const nextSprintDates = (sprints: Pick<AiStudioSprint, 'endDate' | 'status'>[], today: string): { startDate: string; endDate: string } => {
  const last = sprints.filter(s => s.status !== 'CLOSED').map(s => s.endDate).sort().pop();
  const startMs = Math.max(Date.parse(`${today}T00:00:00Z`), last ? Date.parse(`${last}T00:00:00Z`) + 86_400_000 : 0);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { startDate: iso(startMs), endDate: iso(startMs + 13 * 86_400_000) };
};

/** The task history's line for a plan change ({ milestone: { from, to } } / { sprint: { from, to, carried } }), or null */
export const planChange = (d: Record<string, unknown> | null | undefined): string | null => {
  if (!d) return null;
  const pick = (k: string) => (typeof d[k] === 'object' && d[k] ? d[k] as { from?: string | null; to?: string | null; carried?: boolean } : null);
  const parts: string[] = [];
  const m = pick('milestone');
  if (m) parts.push(m.to ? `Milestone · ${m.to}` : `Out of the milestone ${m.from ?? ''}`.trim());
  const s = pick('sprint');
  if (s) {
    if (s.carried) parts.push(s.to ? `Carried over from ${s.from ?? 'a sprint'} to ${s.to}` : `Carried out of ${s.from ?? 'the sprint'} (in no sprint)`);
    else parts.push(s.to ? `Sprint · ${s.to}` : `Out of the sprint ${s.from ?? ''}`.trim());
  }
  return parts.length ? parts.join(' · ') : null;
};
