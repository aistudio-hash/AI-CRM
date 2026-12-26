import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import type { SalesPerformanceSettings } from '../../shared/contracts.js';
import { fromDatabaseError } from '../http/errors.js';

/** Before migration 20270618000100 is run the database has no such function: the screen then says so instead of failing. */
const missingFunction = (e: PostgrestError | null): boolean => !!e && (e.code === 'PGRST202' || e.code === '42883' || /Could not find the function|function [\w.]+\(.*\) does not exist/i.test(e.message));
const notReady = () => fromDatabaseError({ code: 'P0001', message: 'VALIDATION_ERROR: The Sales performance settings are not set up in the database yet. Ask the administrator to run the pending migrations.', details: '', hint: '' } as PostgrestError);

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
}
