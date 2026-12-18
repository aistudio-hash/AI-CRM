import type { SupabaseClient } from '@supabase/supabase-js';
import type { HrDailyReportsPage } from '../../shared/contracts.js';
import type { HrDailyReportsQuery } from '../../shared/validation.js';
import { unwrap } from './base.js';

/** HR > Daily Reports (20270509000100): one database function reads the submitted daily reports as the signed-in person; the database decides who is HR. */
export class HrDailyReportRepository {
  constructor(private readonly db: SupabaseClient) {}
  async list(q: HrDailyReportsQuery): Promise<HrDailyReportsPage> {
    return unwrap(await this.db.rpc('hr_daily_reports', {
      p_division: q.division, p_from: q.from ?? null, p_to: q.to ?? null, p_designation: q.designation ?? null, p_employee: q.employeeId ?? null,
      p_limit: q.pageSize, p_offset: (q.page - 1) * q.pageSize,
      // (20270510000100) sent only when a department is chosen, so the screen still works before that migration is run
      ...(q.departmentId ? { p_department: q.departmentId } : {})
    })) as HrDailyReportsPage;
  }
}
