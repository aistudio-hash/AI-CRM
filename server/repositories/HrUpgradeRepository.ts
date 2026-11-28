import type { SupabaseClient } from '@supabase/supabase-js';
import type { AttendanceExportPage, AttendanceStatement, AttendanceStatementOptions, OfficeHoliday, PerformanceReviewDetail, PerformanceReviewList, ReviewDetail, ReviewList, ReviewQueue,
  TelecallerPerformanceList, TelecallerProfile, TelecallerReviewPolicy, TelecallerTarget, TelecallerWeekRow } from '../../shared/hrUpgrade.js';
import { unwrap } from './base.js';

/**
 * HR dashboard upgrade (docs/hr-dashboard-upgrade.md). Every call is one database function, run with the caller's JWT: the database decides
 * who may see or change what (HR, the assigned reviewers, the department's heads and CEOs, Department HR).
 */
export class HrUpgradeRepository {
  constructor(private readonly db: SupabaseClient) {}
  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }
  // Phase 1 / 4: confirmation and internship reviews
  reviews(filters: Record<string, unknown>) { return this.rpc<ReviewList>('hr_reviews_list', { p_filters: filters }); }
  myReviews() { return this.rpc<ReviewQueue>('hr_review_my_queue'); }
  review(id: string) { return this.rpc<ReviewDetail>('hr_review_detail', { p_cycle: id }); }
  saveEvaluation(id: string, role: string, p: Record<string, unknown>) { return this.rpc<ReviewDetail>('hr_review_save', { p_cycle: id, p_role: role, p }); }
  returnEvaluation(id: string, role: string, reason: string) { return this.rpc<ReviewDetail>('hr_review_return', { p_cycle: id, p_role: role, p_reason: reason }); }
  reassign(id: string, role: string, profileId: string, reason: string) {
    return this.rpc<ReviewDetail>('hr_review_reassign', { p_cycle: id, p_role: role, p_profile: profileId, p_reason: reason });
  }
  start(id: string) { return this.rpc<ReviewDetail>('hr_review_start', { p_cycle: id }); }
  decide(id: string, p: Record<string, unknown>) { return this.rpc<ReviewDetail>('hr_review_decide', { p_cycle: id, p }); }
  holidays(year: number | null) { return this.rpc<OfficeHoliday[]>('office_holidays_list', { p_year: year }); }
  setHoliday(day: string, name: string | null, remove: boolean) { return this.rpc<OfficeHoliday[]>('office_holiday_set', { p_day: day, p_name: name, p_remove: remove }); }
  // Phase 2: attendance statement
  statement(f: Record<string, unknown>) { return this.rpc<AttendanceStatement>('attendance_statement', { f }); }
  statementOptions() { return this.rpc<AttendanceStatementOptions>('attendance_statement_options'); }
  exportPage(f: Record<string, unknown>, type: string, format: string, offset: number, limit: number) {
    return this.rpc<AttendanceExportPage>('attendance_export', { f, p_type: type, p_format: format, p_offset: offset, p_limit: limit });
  }
  exportHistory() { return this.rpc<unknown[]>('attendance_export_history', { p_limit: 50 }); }
  setBiometricId(profileId: string, biometricId: string | null) { return this.rpc<unknown>('hr_set_biometric_id', { p_profile: profileId, p_biometric: biometricId }); }
  // Phase 3: Telecaller performance, targets, the review policy, review meetings, HR's reports and improvement plans
  telecallerPerformance(f: Record<string, unknown>) { return this.rpc<TelecallerPerformanceList>('tc_performance_list', { f }); }
  telecallerProfile(profileId: string, weeks: number) { return this.rpc<TelecallerProfile>('tc_performance_profile', { p: profileId, p_weeks: weeks }); }
  myTelecallerPerformance() { return this.rpc<TelecallerProfile>('tc_my_performance'); }
  telecallerTargets() { return this.rpc<TelecallerTarget[]>('tc_targets_list'); }
  setTelecallerTarget(p: Record<string, unknown>) { return this.rpc<TelecallerTarget[]>('tc_target_set', { p }); }
  updateTelecallerTarget(id: string, p: Record<string, unknown>) { return this.rpc<TelecallerTarget[]>('tc_target_update', { p_id: id, p }); }
  reviewPolicy() { return this.rpc<TelecallerReviewPolicy>('tc_policy_get'); }
  setReviewPolicy(p: Record<string, unknown>) { return this.rpc<TelecallerReviewPolicy>('tc_policy_set', { p }); }
  recalculateWeek(id: string, reason: string) { return this.rpc<TelecallerWeekRow>('tc_recalculate', { p_id: id, p_reason: reason }); }
  performanceReviews(f: Record<string, unknown>) { return this.rpc<PerformanceReviewList>('tc_reviews_list', { f }); }
  performanceReview(id: string) { return this.rpc<PerformanceReviewDetail>('tc_review_get', { p_id: id }); }
  scheduleReview(id: string, startsAt: string | null, cancel: boolean, note: string | null) {
    return this.rpc<TelecallerWeekRow>('tc_review_schedule', { p_id: id, p_starts_at: startsAt, p_cancel: cancel, p_note: note });
  }
  submitReviewReport(id: string, p: Record<string, unknown>) { return this.rpc<TelecallerProfile>('tc_review_report', { p_id: id, p }); }
  saveImprovementPlan(p: Record<string, unknown>) { return this.rpc<TelecallerProfile>('tc_plan_save', { p }); }
  closeImprovementPlan(id: string, remarks: string) { return this.rpc<TelecallerProfile>('tc_plan_close', { p_plan: id, p_remarks: remarks }); }
}
