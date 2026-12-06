import type { AiStudioReportWorkEntry, AiStudioReportWorkSummary, AiStudioTaskUpdateKindForReport } from '../../../shared/contracts';

/**
 * Phase 7a (20270415001900): the daily report shows every kind of work recorded on the task, so each entry says what it is (a code review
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
  `${e.status === 'COMPLETED' ? 'Completed' : e.status === 'ON_HOLD' ? 'On hold' : 'In progress'} · ${e.progress}%`;

/** the line above an entry's note, after its time: "Completed · 100%", "Stage moved · In development → Code review", "Test result" */
export function entryHeading(e: Pick<AiStudioReportWorkEntry, 'kind' | 'status' | 'progress' | 'stageFrom' | 'stageTo'>): string {
  const kind = e.kind ?? 'PROGRESS';
  if (kind === 'PROGRESS') return statusText(e);
  const move = e.stageFrom && e.stageTo && e.stageFrom !== e.stageTo ? ` · ${stageLabel(e.stageFrom)} → ${stageLabel(e.stageTo)}`
    : e.stageTo ? ` · ${stageLabel(e.stageTo)}` : '';
  return `${KIND_LABEL[kind] ?? kind}${move}`;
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
