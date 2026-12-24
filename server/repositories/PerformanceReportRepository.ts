import type { SupabaseClient } from '@supabase/supabase-js';
import type { PerfDemoMeetings, PerfOptions, PerfReport } from '../../shared/contracts.js';
import type { PerfReportQuery } from '../../shared/validation.js';
import { unwrap } from './base.js';

/** Employee Performance reports (20270507000100): every call is one database function that reads the caller from the login and decides who may be seen. */
export class PerformanceReportRepository {
  constructor(private readonly db: SupabaseClient) {}
  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> { return unwrap(await this.db.rpc(fn, args)) as T; }
  access() { return this.rpc<{ hr: boolean }>('perf_access'); }
  options() { return this.rpc<PerfOptions>('perf_options'); }
  /** 20270526000100: every person the caller may see, whatever their designation */
  optionsAll() { return this.rpc<PerfOptions>('perf_options_all'); }
  /** (20270608000100) the demo meetings of the same people: the database applies the same rule again */
  demoMeetings(q: PerfReportQuery) {
    return this.rpc<PerfDemoMeetings>('perf_demo_meetings', { p_from: q.from, p_to: q.to, p_department: q.departmentId ?? null, p_designation: q.designation ?? null, p_profile: q.profileId ?? null });
  }
  report(q: PerfReportQuery) {
    return this.rpc<PerfReport>('perf_report', { p_from: q.from, p_to: q.to, p_department: q.departmentId ?? null, p_designation: q.designation ?? null, p_profile: q.profileId ?? null });
  }
  /** 20270526000100: perf_report, with one chosen employee reported as the job role HR chose (or their own designation, or none) */
  reportAs(q: PerfReportQuery) {
    return this.rpc<PerfReport>('perf_report_as', { p_from: q.from, p_to: q.to, p_department: q.departmentId ?? null, p_designation: q.designation ?? null,
      p_profile: q.profileId ?? null, p_as: q.reportAs ?? null });
  }
}
