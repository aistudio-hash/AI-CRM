import type { AiStudioReviewDecision, AiStudioReviewRound, AiStudioTaskReviews } from '../../../shared/contracts';

/**
 * Phase 5a (20270413000500): the words of the code review section and the body it sends (blank fields left out; the server's schema and
 * the database check it again). Kept apart from the component so it is tested without a browser.
 */
export type ReviewDraft = {
  summary: string; repositoryUrl: string; branch: string; prUrls: string; commitRef: string; filesSummary: string; decisions: string; limitations: string;
};
export const REVIEW_EMPTY: ReviewDraft = { summary: '', repositoryUrl: '', branch: '', prUrls: '', commitRef: '', filesSummary: '', decisions: '', limitations: '' };

/** the pull request links typed one per line (or separated by spaces or commas), each once */
export const prLinks = (text: string): string[] => [...new Set(text.split(/[\s,]+/).map(x => x.trim()).filter(Boolean))];

/** the body sent for a draft */
export function reviewBody(d: ReviewDraft, clientRequestId: string, expectedVersion?: number) {
  const text = (k: keyof ReviewDraft) => (d[k].trim() ? { [k]: d[k].trim() } : {});
  const links = prLinks(d.prUrls);
  return {
    summary: d.summary.trim(), clientRequestId,
    ...text('repositoryUrl'), ...text('branch'), ...text('commitRef'), ...text('filesSummary'), ...text('decisions'), ...text('limitations'),
    ...(links.length ? { prUrls: links } : {}),
    ...(expectedVersion ? { expectedVersion } : {})
  };
}

export const DECISION_LABEL: Record<AiStudioReviewDecision, string> = {
  PENDING: 'Waiting for review', APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested', REJECTED: 'Rejected'
};
export const DECISION_TONE: Record<AiStudioReviewDecision, string> = {
  PENDING: 'border-amber-200 bg-amber-50 text-amber-800',
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  CHANGES_REQUESTED: 'border-orange-200 bg-orange-50 text-orange-800',
  REJECTED: 'border-rose-200 bg-rose-50 text-rose-800'
};

/** "Round 2", and why an earlier round no longer counts */
export const roundTitle = (r: Pick<AiStudioReviewRound, 'round' | 'current' | 'decision'>): string =>
  `Round ${r.round}${r.current ? '' : r.decision === 'APPROVED' ? ' · this approval no longer applies (new work was submitted)' : ' · a newer round was submitted'}`;

/** the links were typed by a person: the screen never says they were checked */
export const linkNote = (r: Pick<AiStudioReviewRound, 'submittedByName'>): string => `Entered by ${r.submittedByName ?? 'the assignee'}, not verified`;

/** where the review stands, in one sentence (null when the task's type has no code review and nothing was submitted) */
export function reviewStatus(v: AiStudioTaskReviews): string | null {
  const latest = v.rounds.find(r => r.current) ?? null;
  if (!v.needsReview && !v.rounds.length) return null;
  if (!latest) return v.canSubmit ? 'Nothing is submitted for review yet. Submit the work when it is ready.' : 'Nothing is submitted for review yet.';
  const who = v.reviewers.length ? v.reviewers.map(p => p.name).join(', ') : 'the Team Lead who gave the task';
  if (latest.decision === 'PENDING') return `Round ${latest.round} waits for review by ${who}.`;
  if (latest.decision === 'APPROVED') return `Round ${latest.round} was approved by ${latest.reviewerName ?? 'the reviewer'}.`;
  return `Round ${latest.round}: ${DECISION_LABEL[latest.decision].toLowerCase()} by ${latest.reviewerName ?? 'the reviewer'}. Submit a new round when the work is ready.`;
}

/** an answer the section can draw (anything else is not shown) */
export const isReviews = (x: unknown): x is AiStudioTaskReviews =>
  !!x && typeof x === 'object' && Array.isArray((x as AiStudioTaskReviews).rounds) && Array.isArray((x as AiStudioTaskReviews).reviewers)
  && typeof (x as AiStudioTaskReviews).needsReview === 'boolean';
