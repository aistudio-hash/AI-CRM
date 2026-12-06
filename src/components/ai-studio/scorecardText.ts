import { AI_STUDIO_SCORECARD_KEYS, type AiStudioScorecardEvidence, type AiStudioScorecardKey, type AiStudioScorecardWeights } from '../../../shared/contracts';
import { aiStudioScorecardDraftSchema } from '../../../shared/validation';

/**
 * Phase 8b (20270415002400, D7): the words and checks of the draft scorecard. Kept apart from the component so a unit test reads them.
 */
export const weightsTotal = (w: Partial<Record<AiStudioScorecardKey, number | string>>) =>
  AI_STUDIO_SCORECARD_KEYS.reduce((sum, k) => sum + (Number.isFinite(Number(w[k])) ? Number(w[k]) : 0), 0);

/** The first problem with the draft form, as the server would say it, or null. */
export const draftError = (weights: Record<AiStudioScorecardKey, string>, teamTarget: string, note: string): string | null => {
  const r = aiStudioScorecardDraftSchema.safeParse({ weights: { ...weights }, teamTarget, note });
  return r.success ? null : r.error.issues[0]?.message ?? 'Please check the form.';
};

export const weightsForm = (w: AiStudioScorecardWeights) =>
  Object.fromEntries(AI_STUDIO_SCORECARD_KEYS.map(k => [k, String(w[k] ?? 0)])) as Record<AiStudioScorecardKey, string>;

/** A score or a category value: "No data" when nothing was recorded (left out, never zero). */
export const scoreText = (v: number | null | undefined) => (v === null || v === undefined ? 'No data' : `${v}`);

const of = (a: number, b: number, what: string) => `${a} of ${b} ${what}`;
/** What a category counted, in words. */
export const evidenceText = (key: AiStudioScorecardKey, e: AiStudioScorecardEvidence): string => {
  switch (key) {
    case 'delivery': return e.delivery.completedWithDeadline ? of(e.delivery.onTime, e.delivery.completedWithDeadline, 'completed on time') : 'No task with a deadline completed';
    case 'quality': return [
      e.quality.codeApprovals ? of(e.quality.firstRoundApprovals, e.quality.codeApprovals, 'code reviews approved in the first round') : null,
      e.quality.completed ? of(e.quality.neverReopened, e.quality.completed, 'completed tasks never reopened') : null
    ].filter(Boolean).join(' · ') || 'No code review approved and no task completed';
    case 'testing': return e.testing.qaApprovals ? of(e.testing.firstRoundQa, e.testing.qaApprovals, 'QA approvals in the first round') : 'No QA approval';
    case 'ownership': return e.ownership.changesRequested ? of(e.ownership.followedUp, e.ownership.changesRequested, 'requested changes followed by a new round') : 'No change was requested';
    case 'team': return e.team.reviews + e.team.helpedTasks
      ? `${e.team.reviews} review${e.team.reviews === 1 ? '' : 's'} for others · ${e.team.helpedTasks} task${e.team.helpedTasks === 1 ? '' : 's'} of others worked on · target ${e.team.target}`
      : 'No review and no work on other people\'s tasks';
    case 'documentation': return e.documentation.approvalPct === null && e.documentation.consistencyPct === null ? 'No daily report expected or submitted'
      : `Reports approved: ${e.documentation.approvalPct ?? 'no data'}% · consistency: ${e.documentation.consistencyPct ?? 'no data'}%`;
  }
};

/** The difference of the draft from the current score, for the table: "+4.2", "−3", or null. */
export const scoreDelta = (current: number | null, draft: number | null) => {
  if (current === null || draft === null) return null;
  const d = Math.round((draft - current) * 10) / 10;
  return d === 0 ? '±0' : d > 0 ? `+${d}` : `−${Math.abs(d)}`;
};
