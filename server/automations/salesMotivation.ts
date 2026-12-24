import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { isMissingFunction } from './attendanceReminders.js';
import { processDeliveries } from './notificationDelivery.js';

/**
 * Sales Motivation (migration 20270609000100). On the same 5-minute scheduled run as the attendance reminders, the database checks the call milestones of
 * Telecallers whose calls were synchronised in the last 20 minutes and the "all follow-ups done" result of people who have follow-ups today, and writes the
 * points and notices that are due (public.sales_motivation_run). Demos, hand-overs and conversions are handled by triggers at the moment they happen.
 * Nothing happens while the Super Admin has the system switched off (the database answers { skipped: 'DISABLED' }), and before the migration is run this does nothing.
 *
 * Stage 5 (migration 20270614000100): the same run also asks the database for the daily reminder and the weekly and monthly summaries
 * (public.sales_motivation_schedule_run, which keeps its own log so that a second run in the same period writes nothing), and sends the pushes that the
 * notices queued: the delivery step of the reminders runs earlier in the same call, so without this the pushes would wait for the next run.
 * Each part is separate: a failure in one never stops another, and before the stage 5 migration only the first part runs.
 */
/** Stage 7 (migration 20270617000100) adds the morning message to the schedule: `mornings` is 0 before it is run. */
export interface SalesMotivationSchedule { mornings: number; reminders: number; weekly: number; monthly: number; skipped?: string }
export interface SalesMotivationRun { telecallers: number; followUps: number; skipped?: string; schedule?: SalesMotivationSchedule; pushes?: { sent: number } }

const SCHEDULE_PUSH_BUDGET_MS = 7_000;
const SCHEDULE_PUSH_LIMIT = 30;

async function runSchedule(now?: Date): Promise<SalesMotivationSchedule> {
  const { data, error } = await getServiceClient().rpc('sales_motivation_schedule_run', now ? { p_now: now.toISOString() } : {});
  if (isMissingFunction(error)) return { mornings: 0, reminders: 0, weekly: 0, monthly: 0, skipped: 'MIGRATION_NOT_RUN' };
  if (error) throw new Error(`Sales motivation reminders could not be scheduled: ${error.message}`);
  const r = (data ?? {}) as { mornings?: number; reminders?: number; weekly?: number; monthly?: number; skipped?: string };
  return { mornings: Number(r.mornings) || 0, reminders: Number(r.reminders) || 0, weekly: Number(r.weekly) || 0, monthly: Number(r.monthly) || 0, ...(r.skipped ? { skipped: r.skipped } : {}) };
}

export async function runSalesMotivation(now?: Date): Promise<SalesMotivationRun> {
  if (!hasServiceClient()) return { telecallers: 0, followUps: 0, skipped: 'NO_DATABASE' };
  const { data, error } = await getServiceClient().rpc('sales_motivation_run', now ? { p_now: now.toISOString() } : {});
  if (isMissingFunction(error)) return { telecallers: 0, followUps: 0, skipped: 'MIGRATION_NOT_RUN' };
  if (error) throw new Error(`Sales motivation could not be evaluated: ${error.message}`);
  const r = (data ?? {}) as { telecallers?: number; followUps?: number; skipped?: string };
  const out: SalesMotivationRun = { telecallers: Number(r.telecallers) || 0, followUps: Number(r.followUps) || 0, ...(r.skipped ? { skipped: r.skipped } : {}) };
  if (r.skipped === 'DISABLED') return out;
  try {
    out.schedule = await runSchedule(now);
  } catch (e) {
    console.error(e instanceof Error ? e.message : 'Sales motivation schedule failed');
  }
  // the pushes the notices of this run queued (and those the triggers queued since the last run), within a small time budget
  const pushed = await processDeliveries({ limit: SCHEDULE_PUSH_LIMIT, budgetMs: SCHEDULE_PUSH_BUDGET_MS }).catch(() => null);
  if (pushed) out.pushes = { sent: Number(pushed.accepted) || 0 };
  return out;
}
