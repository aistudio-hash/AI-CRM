import { localDateKey, type TaskNode, type TaskPriority, type TaskStatus } from '../../../lib/workTasks';

/**
 * The Operations Head's "Tasks you assigned" list: search, filters and sorting, done on the tasks already loaded (at most the 200 newest the database
 * returns). Every value is read from the task; "overdue" is calculated from the due date and the status, never stored.
 */
export type OpsSort = 'NEWEST' | 'LATEST_UPDATE' | 'PROGRESS' | 'OVERDUE';
export type DeadlineFilter = '' | 'OVERDUE' | 'TODAY' | 'WEEK' | 'NONE';
export interface OpsFilters { q: string; status: '' | TaskStatus | 'OVERDUE'; department: string; priority: '' | TaskPriority; deadline: DeadlineFilter; sort: OpsSort }
export const EMPTY_FILTERS: OpsFilters = { q: '', status: '', department: '', priority: '', deadline: '', sort: 'NEWEST' };

export const SORT_LABEL: Record<OpsSort, string> = { NEWEST: 'Newest first', LATEST_UPDATE: 'Latest update', PROGRESS: 'Progress (highest first)', OVERDUE: 'Overdue first' };
export const DEADLINE_LABEL: Record<Exclude<DeadlineFilter, ''>, string> = { OVERDUE: 'Overdue', TODAY: 'Due today', WEEK: 'Due in the next 7 days', NONE: 'No deadline' };

export const isNodeOverdue = (n: Pick<TaskNode, 'status' | 'dueDate'>, today = localDateKey()) => !!n.dueDate && n.status !== 'COMPLETED' && n.dueDate < today;

/** Every person who has a part of the task, at every level below it. */
function everyone(n: TaskNode, out: string[] = []): string[] {
  out.push(n.assignee.name, n.assignedBy.name);
  n.children.forEach(c => everyone(c, out));
  return out;
}

/** The time of the newest update anywhere in the chain, else when the task was given. */
export function lastActivity(n: TaskNode): string {
  let best = n.latestUpdate?.at ?? n.assignedAt;
  for (const c of n.children) { const x = lastActivity(c); if (x > best) best = x; }
  return best;
}

function weekFrom(today: string): string {
  const d = new Date(`${today}T00:00:00`);
  d.setDate(d.getDate() + 7);
  return localDateKey(d);
}

export function filterTasks(list: TaskNode[], f: OpsFilters, today = localDateKey()): TaskNode[] {
  const q = f.q.trim().toLowerCase();
  const week = weekFrom(today);
  const kept = list.filter(n => {
    if (q && !(n.title.toLowerCase().includes(q) || everyone(n).some(name => name.toLowerCase().includes(q)))) return false;
    if (f.status === 'OVERDUE' ? !isNodeOverdue(n, today) : f.status && n.status !== f.status) return false;
    if (f.department && n.department !== f.department) return false;
    if (f.priority && n.priority !== f.priority) return false;
    switch (f.deadline) {
      case 'OVERDUE': if (!isNodeOverdue(n, today)) return false; break;
      case 'TODAY': if (n.dueDate !== today) return false; break;
      case 'WEEK': if (!n.dueDate || n.dueDate < today || n.dueDate > week) return false; break;
      case 'NONE': if (n.dueDate) return false; break;
      default: break;
    }
    return true;
  });
  const copy = [...kept];
  if (f.sort === 'LATEST_UPDATE') copy.sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
  else if (f.sort === 'PROGRESS') copy.sort((a, b) => b.progress - a.progress || lastActivity(b).localeCompare(lastActivity(a)));
  else if (f.sort === 'OVERDUE') {
    copy.sort((a, b) => Number(isNodeOverdue(b, today)) - Number(isNodeOverdue(a, today))
      || (isNodeOverdue(a, today) && isNodeOverdue(b, today) ? (a.dueDate ?? '').localeCompare(b.dueDate ?? '') : 0)
      || b.assignedAt.localeCompare(a.assignedAt));
  }
  return copy; // NEWEST: the order the database gave (newest first)
}

export const departmentsOf = (list: TaskNode[]) => [...new Set(list.map(n => n.department).filter((d): d is string => !!d))].sort((a, b) => a.localeCompare(b));
export const hasFilters = (f: OpsFilters) => !!(f.q.trim() || f.status || f.department || f.priority || f.deadline);
