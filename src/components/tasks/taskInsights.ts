import { localDateKey, type ManagerNote, type TaskStatus, type TaskUpdateRecord } from '../../lib/workTasks';

/**
 * What the task workspace derives from what the database reports, in one place and testable without a screen. Nothing here is stored or invented:
 * the previous status and progress of an update are the values of the update before it, and the timing is calculated from the dates.
 */

/** An update with the status and progress it replaced (the first update replaces "Pending, 0%"). */
export interface UpdateStep { update: TaskUpdateRecord; prevStatus: TaskStatus; prevProgress: number }

/** `newestFirst` is the order the database returns; the result keeps that order. */
export function withPrevious(newestFirst: TaskUpdateRecord[]): UpdateStep[] {
  return newestFirst.map((u, i) => {
    const before = newestFirst[i + 1];
    return { update: u, prevStatus: before?.status ?? 'ASSIGNED', prevProgress: before?.progress ?? 0 };
  });
}

export type TimingKind = 'NO_DEADLINE' | 'ON_TRACK' | 'DUE_TODAY' | 'OVERDUE' | 'DONE_ON_TIME' | 'DONE_LATE';
export interface Timing { kind: TimingKind; days: number; label: string }

const dayNumber = (key: string) => Math.floor(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 86_400_000);
const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** Whether the task is on time, due today, overdue (and by how many days) or, when completed, finished on time or late. Dates are local calendar days. */
export function taskTiming(t: { status: TaskStatus; dueDate: string | null; completedAt: string | null }, today = localDateKey()): Timing {
  if (!t.dueDate) return { kind: 'NO_DEADLINE', days: 0, label: t.status === 'COMPLETED' ? 'Completed' : 'No deadline set' };
  if (t.status === 'COMPLETED') {
    const done = t.completedAt ? localDateKey(new Date(t.completedAt)) : today;
    const late = dayNumber(done) - dayNumber(t.dueDate);
    return late > 0 ? { kind: 'DONE_LATE', days: late, label: `Completed ${plural(late)} late` } : { kind: 'DONE_ON_TIME', days: 0, label: 'Completed on time' };
  }
  const diff = dayNumber(today) - dayNumber(t.dueDate);
  if (diff > 0) return { kind: 'OVERDUE', days: diff, label: `Overdue by ${plural(diff)}` };
  if (diff === 0) return { kind: 'DUE_TODAY', days: 0, label: 'Due today' };
  return { kind: 'ON_TRACK', days: -diff, label: `On track, ${plural(-diff)} left` };
}

/** The web addresses written in an update (the project has no file storage for updates, so links are how deliverables are shared). */
export function extractLinks(...texts: (string | null | undefined)[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const m of (text ?? '').matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
      const url = m[0].replace(/[.,;:!?]+$/, '');
      try {
        const u = new URL(url);
        if (u.protocol === 'http:' || u.protocol === 'https:') found.add(u.toString());
      } catch { /* not an address */ }
    }
  }
  return [...found];
}

/** Changes were asked for (or the task reopened) after the employee's latest update, and the employee has not answered yet. */
export function awaitingChanges(notes: ManagerNote[], newestUpdateAt: string | null): boolean {
  const ask = notes.find(n => n.kind === 'CHANGES_REQUESTED' || n.kind === 'REOPENED'); // newest first
  return !!ask && (!newestUpdateAt || new Date(ask.at).getTime() > new Date(newestUpdateAt).getTime());
}

export const NOTE_LABEL: Record<ManagerNote['kind'], string> = {
  COMMENT: 'Comment', FEEDBACK: 'Feedback', CHANGES_REQUESTED: 'Changes requested', REOPENED: 'Task reopened', DEADLINE_CHANGED: 'Deadline changed'
};
