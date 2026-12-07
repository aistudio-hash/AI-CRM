import type { TaskNode, TaskPriority, TaskStatus, TaskUpdateRecord } from '../../lib/workTasks';

/**
 * What the Team Tasks screens derive from what the database already says, in one place and with no I/O: the update history with the previous status and
 * progress of each entry, when work started, the completion details, the deadline state, the links in an update, and the CEO's task list (search, filters, sorts).
 * Nothing here is stored: a task is "overdue" or "delayed" only by comparing its due date with today, and progress is always what the employee reported.
 * `today` is passed in (a YYYY-MM-DD key) so the same answer can be tested.
 */

/** One update with what it replaced: the status and progress before it (a first update replaces "Pending, 0%"). */
export interface HistoryEntry extends TaskUpdateRecord { previousStatus: TaskStatus; previousProgress: number }

/** The history oldest first, each entry carrying the status and progress it changed. The input is not changed. */
export function withPrevious(updates: TaskUpdateRecord[]): HistoryEntry[] {
  const ordered = [...updates].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  let status: TaskStatus = 'ASSIGNED';
  let progress = 0;
  return ordered.map(u => {
    const entry: HistoryEntry = { ...u, previousStatus: status, previousProgress: progress };
    status = u.status;
    progress = u.progress;
    return entry;
  });
}

/** When the employee first reported on the task (the closest the data has to "work started"); null before any update. */
export function workStartedAt(updates: TaskUpdateRecord[]): string | null {
  return updates.reduce<string | null>((first, u) => (first === null || u.at < first ? u.at : first), null);
}

/** The employee's final report: the latest Completed update, or null while the task is not completed. */
export function completionUpdate(updates: TaskUpdateRecord[], status: TaskStatus): TaskUpdateRecord | null {
  if (status !== 'COMPLETED') return null;
  return updates.filter(u => u.status === 'COMPLETED').sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}

/** "YYYY-MM-DD" of a moment, in the viewer's time zone (the same day the due-date comparisons use). */
export function dayKey(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const dayNumber = (key: string) => Math.round(Date.parse(`${key}T00:00:00Z`) / 86_400_000);

export type DeadlineState =
  | { kind: 'NO_DATE' }
  | { kind: 'ON_TRACK'; daysLeft: number }
  | { kind: 'OVERDUE'; daysLate: number }
  | { kind: 'COMPLETED_ON_TIME' }
  | { kind: 'COMPLETED_LATE'; daysLate: number };

/** Delayed or not: past the due date and unfinished is overdue; a finished task is judged on the day it was completed. */
export function deadlineState(task: { dueDate: string | null; status: TaskStatus; completedAt: string | null }, today: string): DeadlineState {
  if (!task.dueDate) return { kind: 'NO_DATE' };
  if (task.status === 'COMPLETED') {
    const late = task.completedAt ? dayNumber(dayKey(task.completedAt)) - dayNumber(task.dueDate) : 0;
    return late > 0 ? { kind: 'COMPLETED_LATE', daysLate: late } : { kind: 'COMPLETED_ON_TIME' };
  }
  const left = dayNumber(task.dueDate) - dayNumber(today);
  return left < 0 ? { kind: 'OVERDUE', daysLate: -left } : { kind: 'ON_TRACK', daysLeft: left };
}

export function deadlineText(s: DeadlineState): string {
  const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  switch (s.kind) {
    case 'NO_DATE': return 'No due date';
    case 'ON_TRACK': return s.daysLeft === 0 ? 'Due today' : `On track · ${days(s.daysLeft)} left`;
    case 'OVERDUE': return `Delayed · ${days(s.daysLate)} past the due date`;
    case 'COMPLETED_ON_TIME': return 'Completed on time';
    case 'COMPLETED_LATE': return `Completed ${days(s.daysLate)} late`;
  }
}

export interface TextPart { text: string; href?: string }
/** Splits text into plain parts and http(s) links, so a link written in an update can be opened. Nothing else becomes a link. */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const start = m.index ?? 0;
    const url = m[0].replace(/[.,;:!?)\]'"]+$/, '');
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: url, href: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
/** Every distinct link in the given texts, in order (the "deliverables" an employee pointed to). */
export function linksIn(...texts: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  for (const t of texts) if (t) for (const p of linkParts(t)) if (p.href) seen.add(p.href);
  return [...seen];
}

// ---------------------------------------------------------------------------
// The CEO's "Tasks you assigned" list
// ---------------------------------------------------------------------------
export type OpsStatusFilter = 'ALL' | TaskStatus | 'OVERDUE';
export type OpsDeadlineFilter = 'ALL' | 'OVERDUE' | 'TODAY' | 'WEEK' | 'NONE';
export type OpsSort = 'LATEST_UPDATE' | 'PROGRESS_HIGH' | 'PROGRESS_LOW' | 'OVERDUE_FIRST' | 'NEWEST';
export interface OpsFilters { search: string; status: OpsStatusFilter; department: string; priority: 'ALL' | TaskPriority; deadline: OpsDeadlineFilter }
export const NO_OPS_FILTERS: OpsFilters = { search: '', status: 'ALL', department: 'ALL', priority: 'ALL', deadline: 'ALL' };
export const OPS_SORT_LABEL: Record<OpsSort, string> = {
  LATEST_UPDATE: 'Latest update', PROGRESS_HIGH: 'Progress: highest first', PROGRESS_LOW: 'Progress: lowest first', OVERDUE_FIRST: 'Overdue first', NEWEST: 'Newest first'
};

export const nodeOverdue = (n: TaskNode, today: string) => !!n.dueDate && n.status !== 'COMPLETED' && n.dueDate < today;

function everyone(n: TaskNode): string[] { return [n.assignee.name, ...(n.children ?? []).flatMap(everyone)]; }
/** The newest moment anything happened on the task or below it: an employee's update anywhere in the chain, or when it was assigned. */
export function lastActivityAt(n: TaskNode): string {
  return [n.assignedAt, n.latestUpdate?.at ?? '', ...(n.children ?? []).map(lastActivityAt)].reduce((a, b) => (b > a ? b : a));
}
/** How many people hold the task in the whole chain below this one. */
export const peopleBelow = (n: TaskNode): number => (n.children ?? []).reduce((sum, c) => sum + 1 + peopleBelow(c), 0);

export function matchesOps(n: TaskNode, f: OpsFilters, today: string): boolean {
  const q = f.search.trim().toLowerCase();
  if (q && !n.title.toLowerCase().includes(q) && !everyone(n).some(name => name.toLowerCase().includes(q))) return false;
  if (f.status === 'OVERDUE' ? !nodeOverdue(n, today) : f.status !== 'ALL' && n.status !== f.status) return false;
  if (f.department !== 'ALL' && n.department !== f.department) return false;
  if (f.priority !== 'ALL' && n.priority !== f.priority) return false;
  switch (f.deadline) {
    case 'ALL': return true;
    case 'OVERDUE': return nodeOverdue(n, today);
    case 'TODAY': return n.dueDate === today;
    case 'WEEK': return !!n.dueDate && n.dueDate >= today && dayNumber(n.dueDate) - dayNumber(today) <= 7;
    case 'NONE': return !n.dueDate;
  }
}

export function sortOps(nodes: TaskNode[], sort: OpsSort, today: string): TaskNode[] {
  const finished = (n: TaskNode) => (n.status === 'COMPLETED' ? 1 : 0);
  const byLatest = (a: TaskNode, b: TaskNode) => lastActivityAt(b).localeCompare(lastActivityAt(a));
  const cmp: Record<OpsSort, (a: TaskNode, b: TaskNode) => number> = {
    LATEST_UPDATE: byLatest,
    NEWEST: (a, b) => b.assignedAt.localeCompare(a.assignedAt),
    PROGRESS_HIGH: (a, b) => b.progress - a.progress || byLatest(a, b),
    PROGRESS_LOW: (a, b) => a.progress - b.progress || byLatest(a, b),
    OVERDUE_FIRST: (a, b) => finished(a) - finished(b) || Number(nodeOverdue(b, today)) - Number(nodeOverdue(a, today)) || (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') || byLatest(a, b)
  };
  return [...nodes].sort(cmp[sort]);
}

export const opsDepartments = (nodes: TaskNode[]): string[] => [...new Set(nodes.map(n => n.department).filter((d): d is string => !!d))].sort((a, b) => a.localeCompare(b));

/** The people-facing name of a stored role (the CEO is stored as a Department Head with a flag; task_node already reports OPERATIONS_HEAD). */
export const ROLE_LABEL: Record<string, string> = { OPERATIONS_HEAD: 'CEO', DEPARTMENT_HEAD: 'Department Head', TEAM_HEAD: 'Team Lead', TEAM_MEMBER: 'Team Member', SUPER_ADMIN: 'Super Admin' };
