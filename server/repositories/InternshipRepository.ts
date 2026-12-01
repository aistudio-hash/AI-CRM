import type { SupabaseClient } from '@supabase/supabase-js';
import type { InternManager, InternshipDetail, InternshipList, InternshipRow, InternTypeResult, TeamMemberList } from '../../shared/internships.js';
import { unwrap } from './base.js';

/**
 * Intern management (migration 20270320000100). Every call is one database function run with the caller's JWT: the database allows only the
 * HR members named for intern management (and the Super Admin for the list of them), and checks every date and status again.
 */
export class InternshipRepository {
  constructor(private readonly db: SupabaseClient) {}
  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }
  access() { return this.rpc<{ allowed: boolean }>('hr_intern_access'); }
  list(filters: Record<string, unknown>) { return this.rpc<InternshipList>('hr_internships_list', { p_filters: filters }); }
  detail(key: string) { return this.rpc<InternshipDetail>('hr_internship_detail', { p_employee_key: key }); }
  setType(key: string, type: string) { return this.rpc<InternTypeResult>('hr_intern_set_type', { p_employee_key: key, p_type: type }); }
  setDates(key: string, joining: string, due: string | null, reason: string | null) {
    return this.rpc<InternshipRow>('hr_internship_set_dates', { p_employee_key: key, p_joining: joining, p_due: due, p_reason: reason });
  }
  extend(key: string, due: string, reason: string) { return this.rpc<InternshipRow>('hr_internship_extend', { p_employee_key: key, p_new_due: due, p_reason: reason }); }
  review(key: string, status: string, notes: string | null) {
    return this.rpc<InternshipRow>('hr_internship_review', { p_employee_key: key, p_status: status, p_notes: notes });
  }
  complete(key: string, notes: string | null) { return this.rpc<InternshipRow>('hr_internship_complete', { p_employee_key: key, p_notes: notes }); }
  // Team Members and Confirm (20270324000100)
  teamMembers(filters: Record<string, unknown>) { return this.rpc<TeamMemberList>('hr_team_members_list', { p_filters: filters }); }
  confirm(key: string, notes: string | null) { return this.rpc<InternshipRow>('hr_internship_confirm', { p_employee_key: key, p_notes: notes }); }
  retryEmail(key: string) { return this.rpc<InternshipRow>('hr_internship_email_retry', { p_employee_key: key }); }
  managers() { return this.rpc<InternManager[]>('hr_intern_managers_list'); }
  setManager(profileId: string, allowed: boolean) { return this.rpc<InternManager[]>('hr_intern_manager_set', { p_profile: profileId, p_allowed: allowed }); }
}
