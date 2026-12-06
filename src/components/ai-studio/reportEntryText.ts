import type { AiStudioReportWorkEntry, AiStudioReportWorkSummary, AiStudioTaskUpdateKindForReport } from '../../../shared/contracts';

/**
 * Phase 7a (20270414001900): the daily report shows every kind of work recorded on the task, so each entry says what it is (a code review
 * submission is never read as finished code). An entry without a kind (the API before the migration) is a progress update, as before.
 */

const STAGE: Record<string, string> = {
  BACKLOG: 'Backlog', ASSIGNED: 'Assigned', PLANNING: 'Planning', IN_DEVELOPMENT: 'In development', CODE_REVIEW: 'Code review', TESTING: 'Testing',
  READY_FOR_RELEASE: 'Ready for release', DEPLOYED: 'Deployed', DONE: 'Done', CANCELLED: 'Cancelled'
};
export const stageLabel = (s: string | null | undefined): string => (s ? STAGE[s] ?? s : '');

const KIND_LABEL: Record<AiStudioTaskUpdateKindForReport, string> = {
  PROGRESS: 'Progress', STAGE: 'Stage moved', REVIEW: 'Review', TEST: 'Test result', QA: 'QA decision', BLOCKER: 'Blocker',
  HANDOVER: 'Handover', REOPENED: 'Reopened', CONTRIBUTION: 'Contribution'
};
const KIND_COUNT: Record<AiStudioTaskUpdateKindForReport, [string, string]> = {
  PROGRESS: ['progress update', 'progress updates'], STAGE: ['stage move', 'stage moves'], REVIEW: ['review step', 'review steps'],
  TEST: ['test result', 'test results'], QA: ['QA decision', 'QA decisions'], BLOCKER: ['blocker', 'blockers'], HANDOVER: ['handover', 'handovers'],
  REOPENED: ['reopening', 'reopenings'], CONTRIBUTION: ['contribution', 'contributions']
};

const statusText = (e: Pick<AiStudioReportWorkEntry, 'status' | 'progress'>) =>
  `${e.status === 'COMPLETED' ? 'Completed' : e.status === 'CANCELLED' ? 'Cancelled' : e.status === 'ON_HOLD' ? 'On hold' : 'In progress'} · ${e.progress}%`;

/** the line above an entry's note, after its time: "Completed · 100%", "Stage moved · In development → Code review", "Test result" */
export function entryHeading(e: Pick<AiStudioReportWorkEntry, 'kind' | 'status' | 'progress' | 'stageFrom' | 'stageTo'>): string {
  const kind = e.kind ?? 'PROGRESS';
  if (kind === 'PROGRESS') return statusText(e);
  const move = e.stageFrom && e.stageTo && e.stageFrom !== e.stageTo ? ` · ${stageLabel(e.stageFrom)} → ${stageLabel(e.stageTo)}`
    : e.stageTo ? ` · ${stageLabel(e.stageTo)}` : '';
  return `${KIND_LABEL[kind] ?? kind}${move}`;
}

/**
 * Phase 7b (20270414002000): a task of someone else the person recorded work on that day. It is shown as "Helping" with whose task it is,
 * and never counted as the person's own completion.
 */
export const helpingText = (assigneeName: string | null | undefined): string => (assigneeName ? `Helping · ${assigneeName}'s task` : 'Helping on someone else\'s task');
/** "Helped on 2 tasks of other people" (null: none, or an answer from before the migration) */
export const helpingSummaryText = (n: number | undefined): string | null =>
  n && n > 0 ? `Helped on ${n} task${n === 1 ? '' : 's'} of other people (not counted as completed or in progress)` : null;

/**
 * Phase 7c (20270414002100): the person's ticket work of the day. A reader outside the Developers team gets only the counts.
 */
const BUG_STATUS: Record<string, string> = {
  PENDING: 'Pending', UNDER_REVIEW: 'Under review', IN_PROGRESS: 'In progress', TESTING: 'Testing', NEEDS_INFO: 'Pending information',
  RESOLVED: 'Resolved', REJECTED: 'Rejected', CLOSED: 'Closed'
};
const bugStatus = (s: string) => BUG_STATUS[s] ?? s;
/** "3 ticket updates on 2 tickets" */
export const ticketCountText = (updates: number, tickets: number): string =>
  `${updates} ticket update${updates === 1 ? '' : 's'} on ${tickets} ticket${tickets === 1 ? '' : 's'}`;
/** "Pending → In progress", "Testing" (no change), "" (no status recorded) */
export function ticketStatusText(from: string | null | undefined, to: string | null | undefined): string {
  if (from && to && from !== to) return `${bugStatus(from)} → ${bugStatus(to)}`;
  return to ? bugStatus(to) : from ? bugStatus(from) : '';
}

/** "3 progress updates · 1 stage move · 1 test result" (null: only progress updates, or an answer from before the migration) */
export function kindsText(s: Pick<AiStudioReportWorkSummary, 'byKind'>): string | null {
  const by = s.byKind;
  if (!by) return null;
  const order = Object.keys(KIND_COUNT) as AiStudioTaskUpdateKindForReport[];
  const parts = order.filter(k => (by[k] ?? 0) > 0).map(k => `${by[k]} ${KIND_COUNT[k][by[k] === 1 ? 0 : 1]}`);
  if (parts.length === 0 || (parts.length === 1 && (by.PROGRESS ?? 0) > 0)) return null;
  return parts.join(' · ');
}
