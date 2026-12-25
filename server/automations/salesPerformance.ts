import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { isMissingFunction } from './attendanceReminders.js';

/**
 * Sales performance evaluation, stage 4 (migration 20270620000100). On the same 5-minute scheduled run as the attendance reminders, the database stores the report of
 * every scored person for each day, week and month that is over (public.sales_performance_reports_run): from 6:00 in the morning, a limited number of people in one call,
 * and what an earlier run did not get to. Almost always there is nothing to do and this is one small database call. Before the migration is run this does nothing.
 * It does not depend on the Sales Motivation switch, and it sends no message to anybody.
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
