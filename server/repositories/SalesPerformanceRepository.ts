import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import type { SalesPerformanceHistory, SalesPerformanceReport, SalesPerformanceSettings } from '../../shared/contracts.js';
import { fromDatabaseError } from '../http/errors.js';

/** Before migration 20270618000100 is run the database has no such function: the screen then says so instead of failing. */
const missingFunction = (e: PostgrestError | null): boolean => !!e && (e.code === 'PGRST202' || e.code === '42883' || /Could not find the function|function [\w.]+\(.*\) does not exist/i.test(e.message));
const notReady = () => fromDatabaseError({ code: 'P0001', message: 'VALIDATION_ERROR: The Sales performance settings are not set up in the database yet. Ask the administrator to run the pending migrations.', details: '', hint: '' } as PostgrestError);

const noScoreYet = () => fromDatabaseError({ code: 'P0001', message: 'VALIDATION_ERROR: The Sales performance score is not set up in the database yet. Ask the administrator to run the pending migrations.', details: '', hint: '' } as PostgrestError);

/** The settings of the Sales performance score. Called as the signed-in person: the database refuses everybody but the Managing Director. */
export class SalesPerformanceRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async call(fn: string, args: Record<string, unknown>): Promise<SalesPerformanceSettings> {
    const { data, error } = await this.db.rpc(fn, args);
    if (missingFunction(error)) throw notReady();
    if (error) throw fromDatabaseError(error);
    return data as SalesPerformanceSettings;
  }

  settings(history: boolean): Promise<SalesPerformanceSettings> {
    return this.call('sales_performance_settings_get', { p_history: history });
  }
  setPolicy(p: Record<string, unknown>): Promise<SalesPerformanceSettings> {
    return this.call('sales_performance_policy_set', { p });
  }
  setTarget(p: Record<string, unknown>): Promise<SalesPerformanceSettings> {
    return this.call('sales_performance_target_set', { p });
  }
  endTarget(id: string): Promise<SalesPerformanceSettings> {
    return this.call('sales_performance_target_end', { p_id: id });
  }

  /** The report of the person who is signed in: no id is sent, so there is nobody else's to ask for. */
  async mine(q: { kind: string; day?: string; from?: string; to?: string }): Promise<SalesPerformanceReport> {
    const { data, error } = await this.db.rpc('sales_performance_get', { p_kind: q.kind, p_day: q.day ?? null, p_from: q.from ?? null, p_to: q.to ?? null });
    if (missingFunction(error)) throw noScoreYet();
    if (error) throw fromDatabaseError(error);
    return data as SalesPerformanceReport;
  }
  /** Their stored reports; null before migration 20270629000100 is run (nothing is stored then, and the rest of the page works). */
  async myHistory(q: { kind: string; page: number; pageSize: number }): Promise<SalesPerformanceHistory | null> {
    const { data, error } = await this.db.rpc('sales_performance_history', { p_kind: q.kind, p_page: q.page, p_page_size: q.pageSize });
    if (missingFunction(error)) return null;
    if (error) throw fromDatabaseError(error);
    return data as SalesPerformanceHistory;
  }
}
