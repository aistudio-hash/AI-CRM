import type { AiStudioMyPerformanceRecord } from '../../../shared/contracts';
import { aiStudioPerformanceAnswerSchema } from '../../../shared/validation';

/**
 * Phase 8c (20270415002500, D12): the words of My Performance. Kept apart from the component so a unit test reads them.
 */
export const ratingWords = (r: number | null | undefined) =>
  r ? `${r} of 5 · ${['', 'Needs improvement', 'Below expectations', 'Meets expectations', 'Exceeds expectations', 'Outstanding'][r] ?? ''}`.trim() : 'No rating';

/** What the Team Member answered to this version, or that an answer is waiting. */
export const answerText = (rec: Pick<AiStudioMyPerformanceRecord, 'answer' | 'earlierAnswers'>, dateText: (iso: string) => string): string => {
  if (rec.answer?.decision === 'ACKNOWLEDGED') return `You acknowledged it on ${dateText(rec.answer.at)}.`;
  if (rec.answer?.decision === 'CORRECTION_REQUESTED') return `You asked for a correction on ${dateText(rec.answer.at)}. Your reviewer was told.`;
  return rec.earlierAnswers > 0 ? 'Your reviewer changed this record after your answer. Please read it again and answer.' : 'Waiting for your answer.';
};

/** The first problem with an answer, as the server would say it, or null. */
export const answerError = (decision: 'ACKNOWLEDGED' | 'CORRECTION_REQUESTED', remarks: string): string | null => {
  const r = aiStudioPerformanceAnswerSchema.safeParse({ decision, remarks });
  return r.success ? null : r.error.issues[0]?.message ?? 'Please check the answer.';
};

/** "1 Oct 2026 to 31 Oct 2026" */
export const periodText = (start: string, end: string, dateText: (iso: string) => string) => `${dateText(start)} to ${dateText(end)}`;
