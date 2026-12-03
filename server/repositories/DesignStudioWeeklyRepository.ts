import type { SupabaseClient } from '@supabase/supabase-js';
import type { DswAccess, DswForward, DswForwardPage, DswForwardResult, DswHrRecipients, DswReport, DswWeekly } from '../../shared/contracts.js';
import type { DswForwardInput, DswForwardsQuery, DswReportQuery } from '../../shared/validation.js';
import { unwrap } from './base.js';

/**
 * Amuwa Design Studio weekly reports (20270327000100). Every call is one database function that reads the caller from the login: the Department
 * Head of the department, the HR members named for it, the Super Admin. Nothing here names a person, a role or a department to trust.
 */
export class DesignStudioWeeklyRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  access() { return this.rpc<DswAccess>('dsw_access'); }
  weekly(from: string, to: string) { return this.rpc<DswWeekly>('dsw_weekly', { p_from: from, p_to: to }); }
  report(q: DswReportQuery) { return this.rpc<DswReport>('dsw_report', { p_type: q.type, p_subject: q.subjectId ?? null, p_from: q.from, p_to: q.to }); }
  forward(f: DswForwardInput) {
    return this.rpc<DswForwardResult>('dsw_forward', { p_type: f.type, p_subject: f.subjectId ?? null, p_from: f.from, p_to: f.to, p_targets: f.targets, p_request_id: f.requestId });
  }
  forwards(q: DswForwardsQuery) {
    return this.rpc<DswForwardPage>('dsw_forwards_list', {
      p_from: q.from ?? null, p_to: q.to ?? null, p_type: q.type ?? null, p_review_status: q.reviewStatus ?? null, p_department: q.departmentId ?? null,
      p_page: q.page, p_page_size: q.pageSize
    });
  }
  forwardGet(id: string) { return this.rpc<DswForward>('dsw_forward_get', { p_id: id }); }
  review(id: string, remarks: string | null, reviewed: boolean) { return this.rpc<DswForward>('dsw_forward_review', { p_id: id, p_remarks: remarks, p_reviewed: reviewed }); }
  hrRecipients() { return this.rpc<DswHrRecipients>('dsw_hr_recipients_list'); }
  setHrRecipient(profileId: string, allowed: boolean) { return this.rpc<DswHrRecipients>('dsw_hr_recipient_set', { p_profile: profileId, p_allowed: allowed }); }
}
