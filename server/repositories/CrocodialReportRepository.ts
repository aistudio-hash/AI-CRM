import type { SupabaseClient } from '@supabase/supabase-js';
import type { CrocHrEmployeeActivity, CrocHrOptions, CrocReport, CrocReportAccess, CrocReportFilterChoices, CrocReportOptions, CrocSubmittedReport, CrocSubmittedReportPage } from '../../shared/contracts.js';
import type { CrocReportQuery, CrocReportsListQuery } from '../../shared/validation.js';
import { unwrap } from './base.js';

/** What the database keeps next to a stored report file (the file itself is written by the server before this is recorded). */
export interface CrocReportStoredFile { fileName: string; provider: string; bucket: string; path: string; reference: string | null; etag: string | null; size: number; sha256: string }
export interface CrocReportFileRef { provider: 'SUPABASE' | 'R2'; bucket: string; path: string; sha256: string; size: number }

/**
 * Crocodial activity reports (20270502000100). Every call is one database function that reads the caller from the login and decides what they may
 * see or send: the Operations / Department Head's own people, HR's inbox by scope. Nothing here names a person, a role or a department to trust.
 */
export class CrocodialReportRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  // HR's direct access (20270503000100): the same report for the people HR may see, and one employee's call log
  hrActivity(q: CrocReportQuery) {
    return this.rpc<CrocReport>('croc_hr_activity', {
      p_from: q.from, p_to: q.to, p_department: q.departmentId ?? null, p_division: q.division ?? null, p_designation: q.designation ?? null, p_profile: q.profileId ?? null,
      // sent only when chosen: the argument exists once 20270602000100 is run, and the report works without it before
      ...(q.jobRole ? { p_job_role: q.jobRole } : {})
    });
  }
  hrOptions() { return this.rpc<CrocHrOptions>('croc_hr_options'); }
  hrEmployee(profileId: string, from: string, to: string, limit: number, offset: number) {
    return this.rpc<CrocHrEmployeeActivity>('croc_hr_employee_activity', { p_profile: profileId, p_from: from, p_to: to, p_limit: limit, p_offset: offset });
  }
  access() { return this.rpc<CrocReportAccess>('croc_report_access'); }
  options() { return this.rpc<CrocReportOptions>('croc_report_options'); }
  build(q: CrocReportQuery) {
    return this.rpc<CrocReport>('croc_report_build', {
      p_from: q.from, p_to: q.to, p_department: q.departmentId ?? null, p_division: q.division ?? null, p_designation: q.designation ?? null, p_profile: q.profileId ?? null
    });
  }
  submit(q: CrocReportQuery & { departmentId: string; division: string }, preset: string | null, requestId: string, dataHash: string, file: CrocReportStoredFile) {
    return this.rpc<{ report: CrocSubmittedReport; repeated: boolean; notified?: number }>('croc_report_submit', {
      p_from: q.from, p_to: q.to, p_department: q.departmentId, p_division: q.division, p_designation: q.designation ?? null, p_profile: q.profileId ?? null,
      p_preset: preset, p_request_id: requestId, p_data_hash: dataHash, p_file: file
    });
  }
  list(q: CrocReportsListQuery) {
    return this.rpc<CrocSubmittedReportPage>('croc_reports_list', {
      p_department: q.departmentId ?? null, p_division: q.division ?? null, p_submitted_by: q.submittedBy ?? null, p_from: q.from ?? null, p_to: q.to ?? null,
      p_q: q.q ?? null, p_mine: q.mine === 'true', p_page: q.page, p_page_size: q.pageSize
    });
  }
  filters() { return this.rpc<CrocReportFilterChoices>('croc_report_filters'); }
  get(id: string, action: 'VIEW' | 'DOWNLOAD') { return this.rpc<CrocSubmittedReport & { storage: CrocReportFileRef }>('croc_report_get', { p_id: id, p_action: action }); }
}
