import type { AiStudioDevStage } from '../../../shared/contracts';
import { AI_STUDIO_DEV_STAGE_LABELS, aiStudioTaskCancelSchema } from '../../../shared/validation';

/**
 * Phase 8a (20270415002300, D14): the words for a cancelled task. Kept apart from the component so a unit test reads them.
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

/**
 * Phase 11: a section of a cancelled task's window shows what was done and offers nothing (the database refuses every change until the task is
 * restored; this only stops offering buttons that would be refused). Every "can..." flag, at any depth, becomes false; nothing else changes.
 */
export function noActions<T>(v: T): T {
  if (Array.isArray(v)) return v.map(x => noActions(x)) as T;
  if (v === null || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) =>
    [k, /^can[A-Z]/.test(k) && typeof x === 'boolean' ? false : noActions(x)])) as T;
}
