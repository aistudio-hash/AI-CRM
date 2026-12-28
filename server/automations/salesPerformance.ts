import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { isMissingFunction } from './attendanceReminders.js';

/**
 * Sales performance evaluation, stage 4 (migration 20270629000100). On the same 5-minute scheduled run as the attendance reminders, the database stores the report of
 * every scored person for each day, week and month that is over (public.sales_performance_reports_run): from 6:00 in the morning, a limited number of people in one call,
 * and what an earlier run did not get to. Almost always there is nothing to do and this is one small database call. Before the migration is run this does nothing.
 * It does not depend on the Sales Motivation switch, and it sends no message to anybody: that is runSalesPerformanceNotices below.
 */
export interface SalesPerformanceRun { stored: number; periods: number; failed: number; skipped?: string }

const PEOPLE_PER_CALL = 40;
const MAX_CALLS = 5;
const BUDGET_MS = 6_000;

export async function runSalesPerformanceReports(now?: Date): Promise<SalesPerformanceRun> {
  const out: SalesPerformanceRun = { stored: 0, periods: 0, failed: 0 };
  if (!hasServiceClient()) return { ...out, skipped: 'NO_DATABASE' };
  const until = Date.now() + BUDGET_MS;
  for (let call = 0; call < MAX_CALLS && Date.now() < until; call++) {
    const { data, error } = await getServiceClient().rpc('sales_performance_reports_run', { p_limit: PEOPLE_PER_CALL, ...(now ? { p_now: now.toISOString() } : {}) });
    if (isMissingFunction(error)) return { ...out, skipped: 'MIGRATION_NOT_RUN' };
    if (error) throw new Error(`Sales performance reports could not be stored: ${error.message}`);
    const r = (data ?? {}) as { stored?: number; periods?: number; failed?: number; more?: boolean; skipped?: string };
    out.stored += Number(r.stored) || 0;
    out.periods += Number(r.periods) || 0;
    out.failed += Number(r.failed) || 0;
    if (r.skipped) out.skipped = r.skipped;
    if (!r.more) break;
  }
  return out;
}

/**
 * Stage 7 (migration 20270701000100): the motivation notices about the score, on the same run and after the reports are stored: 80% and 100% of a monthly target (each
 * person at most once an hour), a personal best and a better week (once, the day after the period ended). The database decides who is told what, once, and holds back
 * what the motivation settings do not allow (switch, quiet hours, daily limit). Before the migration is run this does nothing.
 */
export interface SalesPerformanceNotices { targets: number; scores: number; failed: number; skipped?: string }

export async function runSalesPerformanceNotices(now?: Date): Promise<SalesPerformanceNotices> {
  const none: SalesPerformanceNotices = { targets: 0, scores: 0, failed: 0 };
  if (!hasServiceClient()) return { ...none, skipped: 'NO_DATABASE' };
  const { data, error } = await getServiceClient().rpc('sales_performance_notices_run', now ? { p_now: now.toISOString() } : {});
  if (isMissingFunction(error)) return { ...none, skipped: 'MIGRATION_NOT_RUN' };
  if (error) throw new Error(`Sales performance notices could not be written: ${error.message}`);
  const r = (data ?? {}) as { targets?: number; scores?: number; failed?: number; skipped?: string };
  return { targets: Number(r.targets) || 0, scores: Number(r.scores) || 0, failed: Number(r.failed) || 0, ...(r.skipped ? { skipped: r.skipped } : {}) };
}

/**
 * The weekly and the monthly report, sent to HR (migration 20270704000100): on the first working day after the period, from 10:00, once for each person in HR. The database
 * decides who gets it and about whom. It does not depend on the Sales Motivation switch. Before the migration is run this does nothing.
 */
export interface SalesPerformanceHrReport { sent: number; failed: number; skipped?: string }

export async function runSalesPerformanceHrReport(now?: Date): Promise<SalesPerformanceHrReport> {
  if (!hasServiceClient()) return { sent: 0, failed: 0, skipped: 'NO_DATABASE' };
  const { data, error } = await getServiceClient().rpc('sales_performance_hr_report_run', now ? { p_now: now.toISOString() } : {});
  if (isMissingFunction(error)) return { sent: 0, failed: 0, skipped: 'MIGRATION_NOT_RUN' };
  if (error) throw new Error(`The Sales performance report could not be sent to HR: ${error.message}`);
  const r = (data ?? {}) as { sent?: number; failed?: number; skipped?: string };
  return { sent: Number(r.sent) || 0, failed: Number(r.failed) || 0, ...(r.skipped ? { skipped: r.skipped } : {}) };
}
