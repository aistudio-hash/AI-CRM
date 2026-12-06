import type { AiStudioDoneCheck, AiStudioReviewDecision, AiStudioSignoffRound, AiStudioTaskSignoff } from '../../../shared/contracts';
import { AI_STUDIO_DEV_STAGE_LABELS } from '../../../shared/validation';

/**
 * Phase 5d (20270414001600): the words of the sign-off section (the QA decision, the completion request and its approval, the definition
 * of done) and the bodies it sends. Kept apart from the component so it is tested without a browser. Who may do what, and whether the task
 * is done, is the database's: the screen only shows what it answered.
 */

export const QA_LABEL: Record<AiStudioReviewDecision, string> = {
  PENDING: 'Waiting', APPROVED: 'QA approved', CHANGES_REQUESTED: 'More testing', REJECTED: 'Returned to development'
};
export const COMPLETION_LABEL: Record<AiStudioReviewDecision, string> = {
  PENDING: 'Waiting for sign-off', APPROVED: 'Signed off', CHANGES_REQUESTED: 'Changes asked', REJECTED: 'Returned to development'
};
export const decisionLabel = (r: Pick<AiStudioSignoffRound, 'kind' | 'decision'>): string =>
  (r.kind === 'QA' ? QA_LABEL : COMPLETION_LABEL)[r.decision];

/** "QA decision 2", "Completion request 1 · a newer request was made" */
export const signoffRoundTitle = (r: Pick<AiStudioSignoffRound, 'kind' | 'round' | 'current'>): string =>
  `${r.kind === 'QA' ? 'QA decision' : 'Completion request'} ${r.round}${r.current ? '' : r.kind === 'QA' ? ' · a newer QA decision was made' : ' · a newer request was made'}`;

const stageName = (s: string) => AI_STUDIO_DEV_STAGE_LABELS[s as keyof typeof AI_STUDIO_DEV_STAGE_LABELS] ?? s;

/** "5 of 8 met" */
export const checksSummary = (checks: Pick<AiStudioDoneCheck, 'ok'>[]): string => `${checks.filter(c => c.ok).length} of ${checks.length} met`;

/** where the sign-off stands, in one sentence */
export function signoffStatus(s: AiStudioTaskSignoff): string {
  const pending = s.rounds.find(r => r.kind === 'COMPLETION' && r.current && r.decision === 'PENDING');
  if (s.devStage === 'DONE') return 'Done: the definition of done held when it was signed off.';
  if (!s.open) return 'This task is not open.';
  if (pending && s.devStage === s.lastStage) {
    return s.canDecideCompletion ? `${pending.submittedByName ?? 'The assignee'} asks you to sign it off.` : 'Asked for the completion: it waits for the approver.';
  }
  if (s.needsQa && s.devStage === 'TESTING') {
    const who = s.qaPeople.length ? s.qaPeople.map(p => p.name).join(', ') : 'the Team Lead who gave the task';
    const qa = s.rounds.find(r => r.kind === 'QA' && r.current);
    if (qa?.decision === 'APPROVED' && s.lastStage === 'TESTING') {
      return s.canRequest ? 'QA approved it. Ask for the completion when the checks below are met.' : 'QA approved it: it waits for the assignee to ask for the completion.';
    }
    return s.canDecideQa ? 'In testing: record the QA decision when the tests are done.' : `In testing: waits for the QA decision by ${who}.`;
  }
  if (s.devStage === s.lastStage) {
    return s.canRequest ? 'At its last stage: ask for the completion.' : 'At its last stage: it waits for the assignee to ask for the completion.';
  }
  return `It is completed from ${stageName(s.lastStage)}, once the checks below are met.`;
}

/** the marks sent for the criteria ticked (one boolean per criterion, in order) */
export const criteriaMarks = (criteria: string[], ticked: ReadonlySet<number>): boolean[] => criteria.map((_, i) => ticked.has(i));

/** who marks the criteria in the completion: the approver for a type without QA, the assignee when nobody approves; QA otherwise */
export const completionMarksCriteria = (s: Pick<AiStudioTaskSignoff, 'needsQa' | 'needsApproval' | 'criteria'>, asker: boolean): boolean =>
  s.criteria.length > 0 && !s.needsQa && (asker ? !s.needsApproval : s.needsApproval);

export interface CompletionDraft { summary: string; documentationUpdated: '' | 'yes' | 'no'; limitations: string }
export const completionDraft = (s: Pick<AiStudioTaskSignoff, 'codeSummary'>): CompletionDraft =>
  ({ summary: s.codeSummary ?? '', documentationUpdated: '', limitations: '' });

/** the body of a completion request (the server's schema says what is missing) */
export function completionBody(d: CompletionDraft, clientRequestId: string, expectedVersion: number | undefined, marks?: boolean[]) {
  return {
    summary: d.summary.trim(),
    ...(d.documentationUpdated ? { documentationUpdated: d.documentationUpdated === 'yes' } : {}),
    limitations: d.limitations.trim(),
    ...(marks ? { criteria: marks } : {}),
    ...(expectedVersion ? { expectedVersion } : {}),
    clientRequestId
  };
}

/** an answer the section can draw (anything else is not shown) */
export const isSignoff = (x: unknown): x is AiStudioTaskSignoff =>
  !!x && typeof x === 'object' && Array.isArray((x as AiStudioTaskSignoff).checks) && Array.isArray((x as AiStudioTaskSignoff).rounds)
  && Array.isArray((x as AiStudioTaskSignoff).criteria) && typeof (x as AiStudioTaskSignoff).lastStage === 'string';
