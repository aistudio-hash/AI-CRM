import type { SupabaseClient } from '@supabase/supabase-js';
import type { PreviousReportDetail, PreviousReportPage } from '../../shared/contracts.js';
import type { PreviousReportEditInput, PreviousReportsQuery } from '../../shared/validation.js';
import { unwrap } from './base.js';

export type PreviousReportSourceKey = 'work' | 'ai-studio';

const FN: Record<PreviousReportSourceKey, { list: string; get: string; edit: string }> = {
  work: { list: 'work_reports_previous', get: 'work_report_previous_get', edit: 'work_report_edit_resubmit' },
  'ai-studio': { list: 'ai_studio_reports_previous', get: 'ai_studio_report_previous_get', edit: 'ai_studio_report_edit_resubmit' }
};

/**
 * Previous Reports (20270326000100): the caller's own submitted daily reports, from the work reports of every department or from AI Studio.
 * Each call is one database function that reads the caller from the login and refuses anybody else's report; nothing here names a person.
 */
export class PreviousReportRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  list(source: PreviousReportSourceKey, q: PreviousReportsQuery) {
    return this.rpc<PreviousReportPage>(FN[source].list, {
      p_from: q.from ?? null, p_to: q.to ?? null, p_status: q.status ?? null, p_search: q.search || null, p_page: q.page, p_page_size: q.pageSize
    });
  }
  get(source: PreviousReportSourceKey, id: string) { return this.rpc<PreviousReportDetail>(FN[source].get, { p_id: id }); }
  editResubmit(source: PreviousReportSourceKey, id: string, e: PreviousReportEditInput) {
    return this.rpc<PreviousReportDetail>(FN[source].edit, {
      p_id: id, p_work_completed: e.workCompleted, p_pending_work: e.pendingWork ?? null, p_remarks: e.remarks ?? null, p_expected_revision: e.expectedRevision ?? null
    });
  }
}
