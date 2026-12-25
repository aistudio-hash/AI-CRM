import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import type {
  SalesDemoTargets,
  SalesMotivationBoard,
  SalesMotivationDeliveries,
  SalesMotivationOverview,
  SalesMotivationPersonPoints,
  SalesMotivationRule,
  SalesMotivationSettings,
  SalesMotivationTarget
} from '../../shared/contracts.js';
import { fromDatabaseError } from '../http/errors.js';

/** Before migration 20270613000100 (or the earlier stages) is run the database has no such function: the screen then reports it instead of failing. */
const missingFunction = (e: PostgrestError | null): boolean => !!e && (e.code === 'PGRST202' || e.code === '42883' || /Could not find the function|function [\w.]+\(.*\) does not exist/i.test(e.message));
const notReady = () => fromDatabaseError({ code: 'P0001', message: 'VALIDATION_ERROR: Sales Motivation is not set up in the database yet. Ask the administrator to run the pending migrations.', details: '', hint: '' } as PostgrestError);

/**
 * The Super Admin's settings (stage 1 functions, each refuses anybody but the Managing Director) and the leaderboard functions (stage 4: they answer by the
 * caller's scope: company, department or team). Every call is made as the signed-in person; the database decides what they may see.
 */
export class SalesMotivationAdminRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (missingFunction(error)) throw notReady();
    if (error) throw fromDatabaseError(error);
    return data as T;
  }

  settings(): Promise<SalesMotivationSettings> {
    return this.call('sales_motivation_settings_get');
  }
  updateSettings(p: Record<string, unknown>): Promise<SalesMotivationSettings> {
    return this.call('sales_motivation_settings_set', { p });
  }
  targets(history: boolean): Promise<SalesMotivationTarget[]> {
    return this.call('sales_motivation_targets_list', { p_history: history });
  }
  setTarget(role: string, metric: string, daily: number | null, monthly: number | null): Promise<SalesMotivationTarget> {
    return this.call('sales_motivation_target_set', { p_role: role, p_metric: metric, p_daily: daily, p_monthly: monthly });
  }
  async endTarget(role: string, metric: string): Promise<void> {
    await this.call<unknown>('sales_motivation_target_end', { p_role: role, p_metric: metric });
  }
  /** Before migration 20270617000100 is run: nothing to show, and the screen says so (the rest of the page keeps working). */
  async demoTargets(): Promise<SalesDemoTargets> {
    const { data, error } = await this.db.rpc('sales_motivation_demo_targets_list');
    if (missingFunction(error)) return { available: false, today: '', canManage: false, options: { departments: [], teams: [], people: [] }, items: [] };
    if (error) throw fromDatabaseError(error);
    return data as SalesDemoTargets;
  }
  setDemoTarget(p: Record<string, unknown>): Promise<SalesDemoTargets> {
    return this.call('sales_motivation_demo_target_set', { p });
  }
  endDemoTarget(id: string): Promise<SalesDemoTargets> {
    return this.call('sales_motivation_demo_target_end', { p_id: id });
  }
  rules(): Promise<SalesMotivationRule[]> {
    return this.call('sales_motivation_rules_list');
  }
  setRule(code: string, p: Record<string, unknown>): Promise<SalesMotivationRule> {
    return this.call('sales_motivation_rule_set', { p_code: code, p });
  }

  leaderboard(q: { period: string; from?: string; to?: string; departmentId?: string; role?: string; page: number; pageSize: number }): Promise<SalesMotivationBoard> {
    return this.call('sales_motivation_leaderboard', {
      p_period: q.period, p_from: q.from ?? null, p_to: q.to ?? null, p_department: q.departmentId ?? null, p_role: q.role ?? null, p_page: q.page, p_page_size: q.pageSize
    });
  }
  overview(q: { period: string; from?: string; to?: string; departmentId?: string; role?: string }): Promise<SalesMotivationOverview> {
    return this.call('sales_motivation_overview', { p_period: q.period, p_from: q.from ?? null, p_to: q.to ?? null, p_department: q.departmentId ?? null, p_role: q.role ?? null });
  }
  personPoints(profileId: string, page: number, pageSize: number): Promise<SalesMotivationPersonPoints> {
    return this.call('sales_motivation_person_points', { p_profile: profileId, p_page: page, p_page_size: pageSize });
  }
  deliveries(q: { from?: string; to?: string; status: string; page: number; pageSize: number }): Promise<SalesMotivationDeliveries> {
    return this.call('sales_motivation_deliveries', { p_from: q.from ?? null, p_to: q.to ?? null, p_status: q.status, p_page: q.page, p_page_size: q.pageSize });
  }
}
