import type { SupabaseClient } from '@supabase/supabase-js';
import type { BaDailyFacts, BaDemoReport, DemoMeeting, DemoMeetingDetail, DemoMeetingList, PerfDemoReports } from '../../shared/contracts.js';
import type { DemoNotesContent } from '../../shared/validation.js';
import { unwrap } from './base.js';

/** Demo meeting notes (20270608000100): every call is one database function that reads the caller from the login and decides what they may see. */
export class DemoNotesRepository {
  constructor(private readonly db: SupabaseClient) {}
  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> { return unwrap(await this.db.rpc(fn, args)) as T; }
  list(q: { status?: string; search?: string; page: number; pageSize: number }) {
    return this.rpc<DemoMeetingList>('demo_notes_list', { p_status: q.status ?? null, p_search: q.search || null, p_page: q.page, p_page_size: q.pageSize });
  }
  get(demo: string) { return this.rpc<DemoMeetingDetail>('demo_notes_get', { p_demo: demo }); }
  save(demo: string, content: DemoNotesContent | null) { return this.rpc<DemoMeetingDetail>('demo_notes_save', { p_demo: demo, p_content: content }); }
  requestSync(demo: string) { return this.rpc<boolean>('demo_notes_request_sync', { p_demo: demo }); }
  dailyDraft(date: string | null) { return this.rpc<BaDailyFacts | null>('demo_notes_daily_draft', { p_date: date }); }
  // the Daily Demo Report (20270611000100)
  myReport(from: string, to: string) { return this.rpc<BaDemoReport>('ba_demo_report', { p_from: from, p_to: to }); }
  report(report: string) { return this.rpc<BaDemoReport | null>('ba_demo_report_get', { p_report: report }); }
  submitted(q: { from: string; to: string; departmentId?: string; profileId?: string }) {
    return this.rpc<PerfDemoReports>('perf_demo_reports', { p_from: q.from, p_to: q.to, p_department: q.departmentId ?? null, p_profile: q.profileId ?? null });
  }
  forReport(report: string) { return this.rpc<DemoMeeting[]>('demo_notes_for_report', { p_report: report }); }
}
