import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { isMissingFunction } from './attendanceReminders.js';

/**
 * Reminders of the follow-ups planned on leads (migration 20270713000100). On the same 5-minute scheduled run as the attendance reminders, the database tells the owner of
 * a lead when a follow-up is due (once, 8:00 to 21:00) and, in the morning of a working day, how many are overdue (public.lead_follow_ups_remind). It writes notifications
 * and queues their pushes; the delivery step of the same run sends those. Before the migration is run this does nothing.
 */
export interface FollowUpRemindersRun { due: number; overdue: number; skipped?: string }

export async function runFollowUpReminders(now?: Date): Promise<FollowUpRemindersRun> {
  if (!hasServiceClient()) return { due: 0, overdue: 0, skipped: 'NO_DATABASE' };
  const { data, error } = await getServiceClient().rpc('lead_follow_ups_remind', now ? { p_now: now.toISOString() } : {});
  if (isMissingFunction(error)) return { due: 0, overdue: 0, skipped: 'MIGRATION_NOT_RUN' };
  if (error) throw new Error(`Follow-up reminders could not be prepared: ${error.message}`);
  const r = (data ?? {}) as { due?: number; overdue?: number; skipped?: string };
  return { due: Number(r.due) || 0, overdue: Number(r.overdue) || 0, ...(r.skipped ? { skipped: r.skipped } : {}) };
}
