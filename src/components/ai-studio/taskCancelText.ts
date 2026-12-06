import type { AiStudioDevStage } from '../../../shared/contracts';
import { AI_STUDIO_DEV_STAGE_LABELS, aiStudioTaskCancelSchema } from '../../../shared/validation';

/**
 * Phase 8a (20270414002300, D14): the words for a cancelled task. Kept apart from the component so a unit test reads them.
 */
const stage = (s: unknown) => (typeof s === 'string' && s in AI_STUDIO_DEV_STAGE_LABELS ? AI_STUDIO_DEV_STAGE_LABELS[s as AiStudioDevStage] : null);

/** The history line of a cancellation or a restore (the database writes both with the kind CANCELLED and says which in details.action). */
export const cancelHistoryLabel = (details: Record<string, unknown> | null | undefined, stageFrom?: AiStudioDevStage | null, stageTo?: AiStudioDevStage | null): string => {
  if (details?.action === 'RESTORED') {
    const to = stage(details.to) ?? stage(stageTo);
    return to ? `Restored · back to ${to}` : 'Restored';
  }
  const from = stage(details?.from) ?? stage(stageFrom);
  return from ? `Cancelled · was ${from}` : 'Cancelled';
};

/** The first problem with a reason, as the server would say it, or null. */
export const cancelReasonError = (reason: string): string | null => {
  const r = aiStudioTaskCancelSchema.safeParse({ reason });
  return r.success ? null : r.error.issues[0]?.message ?? 'Please check the reason.';
};

/** "Cancelled on 5 Dec 2026 by Asha Rao" */
export const cancelledByText = (at: string, byName: string | null, dateText: (iso: string) => string) =>
  `Cancelled on ${dateText(at)}${byName ? ` by ${byName}` : ''}`;
