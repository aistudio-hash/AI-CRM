import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { isMissingFunction } from './attendanceReminders.js';

/**
 * Sales Motivation (migration 20270609000100). On the same 5-minute scheduled run as the attendance reminders, the database checks the call milestones of
 * Telecallers whose calls were synchronised in the last 20 minutes and the "all follow-ups done" result of people who have follow-ups today, and writes the
 * points and notices that are due (public.sales_motivation_run). Demos, hand-overs and conversions are handled by triggers at the moment they happen.
 * Nothing happens while the Super Admin has the system switched off (the database answers { skipped: 'DISABLED' }), and before the migration is run this does nothing.
 */
export interface SalesMotivationRun { telecallers: number; followUps: number; skipped?: string }

export async function runSalesMotivation(now?: Date): Promise<SalesMotivationRun> {
  if (!hasServiceClient()) return { telecallers: 0, followUps: 0, skipped: 'NO_DATABASE' };
  const { data, error } = await getServiceClient().rpc('sales_motivation_run', now ? { p_now: now.toISOString() } : {});
  if (isMissingFunction(error)) return { telecallers: 0, followUps: 0, skipped: 'MIGRATION_NOT_RUN' };
  if (error) throw new Error(`Sales motivation could not be evaluated: ${error.message}`);
  const r = (data ?? {}) as { telecallers?: number; followUps?: number; skipped?: string };
  return { telecallers: Number(r.telecallers) || 0, followUps: Number(r.followUps) || 0, ...(r.skipped ? { skipped: r.skipped } : {}) };
}
