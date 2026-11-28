import type { AttendanceExportPage, AttendanceStatement, AttendanceStatementOptions, OfficeHoliday, PerformanceReviewDetail, PerformanceReviewList, ReviewDetail, ReviewList, ReviewQueue,
  TelecallerPerformanceList, TelecallerProfile, TelecallerReviewPolicy, TelecallerTarget, TelecallerWeekRow } from '../../shared/hrUpgrade.js';
import { attendanceExportSchema, attendanceStatementSchema, biometricIdSchema, holidayQuerySchema, holidaySchema, improvementPlanCloseSchema, improvementPlanCreateSchema,
  improvementPlanUpdateSchema, performanceReviewCancelSchema, performanceReviewListQuerySchema, performanceReviewReportSchema, performanceReviewScheduleSchema,
  reviewDecisionSchema, reviewEvaluationSchema, reviewListQuerySchema, reviewReassignSchema, reviewReturnSchema, telecallerPerformanceQuerySchema, telecallerPolicySchema,
  telecallerProfileQuerySchema, telecallerRecalcSchema, telecallerTargetSchema, telecallerTargetUpdateSchema } from '../../shared/hrUpgrade.js';
import { uuidSchema } from '../../shared/validation.js';
import { sendHrCycleEmails } from '../automations/hrDispatcher.js';
import { parse } from '../http/validate.js';
import type { HrUpgradeRepository } from '../repositories/HrUpgradeRepository.js';

/** HR dashboard upgrade: validates the request; the database decides and records (see HrUpgradeRepository). */
export class HrUpgradeService {
  constructor(
    private readonly repo: HrUpgradeRepository,
    // a confirmation sends its e-mails at once (the same path as the existing Confirm); injectable for tests
    private readonly sendCycle: (cycleId: string) => Promise<{ note?: string }> = id => sendHrCycleEmails(id)
  ) {}

  reviews(query: unknown): Promise<ReviewList> { return this.repo.reviews(parse(reviewListQuerySchema, query ?? {})); }
  myReviews(): Promise<ReviewQueue> { return this.repo.myReviews(); }
  review(id: string): Promise<ReviewDetail> { return this.repo.review(parse(uuidSchema, id)); }
  saveEvaluation(id: string, body: unknown): Promise<ReviewDetail> {
    const i = parse(reviewEvaluationSchema, body);
    return this.repo.saveEvaluation(parse(uuidSchema, id), i.role, { ratings: i.ratings, answers: i.answers, recommendation: i.recommendation ?? null, submit: i.submit });
  }
  returnEvaluation(id: string, body: unknown): Promise<ReviewDetail> {
    const i = parse(reviewReturnSchema, body);
    return this.repo.returnEvaluation(parse(uuidSchema, id), i.role, i.reason);
  }
  reassign(id: string, body: unknown): Promise<ReviewDetail> {
    const i = parse(reviewReassignSchema, body);
    return this.repo.reassign(parse(uuidSchema, id), i.role, i.profileId, i.reason);
  }
  start(id: string): Promise<ReviewDetail> { return this.repo.start(parse(uuidSchema, id)); }
  /** The final decision. A confirmation queues the existing confirmation e-mails; they are sent right here, as Confirm always did. */
  async decide(id: string, body: unknown): Promise<ReviewDetail> {
    const cycleId = parse(uuidSchema, id);
    const i = parse(reviewDecisionSchema, body);
    const detail = await this.repo.decide(cycleId, i as Record<string, unknown>);
    if (i.decision !== 'CONFIRM') return detail;
    let notice: string | undefined;
    try {
      notice = (await this.sendCycle(cycleId)).note;
    } catch {
      notice = 'The confirmation e-mail could not be sent just now. It stays queued and goes out with the next automatic run.';
    }
    const fresh = await this.repo.review(cycleId);
    return notice ? { ...fresh, notice } : fresh;
  }
  holidays(query: unknown): Promise<OfficeHoliday[]> { return this.repo.holidays(parse(holidayQuerySchema, query ?? {}).year ?? null); }
  setHoliday(body: unknown): Promise<OfficeHoliday[]> {
    const i = parse(holidaySchema, body);
    return this.repo.setHoliday(i.day, i.name?.trim() || null, i.remove);
  }
  // Phase 2: attendance statement (the database checks HR / Department HR and the range rules again)
  statement(body: unknown): Promise<AttendanceStatement> { return this.repo.statement(parse(attendanceStatementSchema, body) as Record<string, unknown>); }
  statementOptions(): Promise<AttendanceStatementOptions> { return this.repo.statementOptions(); }
  exportPage(body: unknown): Promise<AttendanceExportPage> {
    const i = parse(attendanceExportSchema, body);
    const f = parse(attendanceStatementSchema, { ...i.filters, view: 'DAILY', page: 1, pageSize: 50 }) as Record<string, unknown>;
    return this.repo.exportPage(f, i.type, i.format, i.offset, i.limit);
  }
  exportHistory() { return this.repo.exportHistory(); }
  setBiometricId(body: unknown) {
    const i = parse(biometricIdSchema, body);
    return this.repo.setBiometricId(i.profileId, i.biometricId || null);
  }
  // Phase 3: Telecaller performance. The database applies the role scope (own / team / department / CEO scope / HR / Super Admin) to every call.
  telecallerPerformance(query: unknown): Promise<TelecallerPerformanceList> {
    return this.repo.telecallerPerformance(parse(telecallerPerformanceQuerySchema, query ?? {}) as Record<string, unknown>);
  }
  telecallerProfile(id: string, query: unknown): Promise<TelecallerProfile> {
    return this.repo.telecallerProfile(parse(uuidSchema, id), parse(telecallerProfileQuerySchema, query ?? {}).weeks ?? 12);
  }
  myTelecallerPerformance(): Promise<TelecallerProfile> { return this.repo.myTelecallerPerformance(); }
  telecallerTargets(): Promise<TelecallerTarget[]> { return this.repo.telecallerTargets(); }
  setTelecallerTarget(body: unknown): Promise<TelecallerTarget[]> { return this.repo.setTelecallerTarget(parse(telecallerTargetSchema, body) as Record<string, unknown>); }
  updateTelecallerTarget(id: string, body: unknown): Promise<TelecallerTarget[]> {
    return this.repo.updateTelecallerTarget(parse(uuidSchema, id), parse(telecallerTargetUpdateSchema, body) as Record<string, unknown>);
  }
  reviewPolicy(): Promise<TelecallerReviewPolicy> { return this.repo.reviewPolicy(); }
  setReviewPolicy(body: unknown): Promise<TelecallerReviewPolicy> { return this.repo.setReviewPolicy(parse(telecallerPolicySchema, body) as Record<string, unknown>); }
  recalculateWeek(id: string, body: unknown): Promise<TelecallerWeekRow> { return this.repo.recalculateWeek(parse(uuidSchema, id), parse(telecallerRecalcSchema, body).reason); }
  performanceReviews(query: unknown): Promise<PerformanceReviewList> {
    return this.repo.performanceReviews(parse(performanceReviewListQuerySchema, query ?? {}) as Record<string, unknown>);
  }
  pendingReviews(): Promise<PerformanceReviewList> { return this.repo.performanceReviews({ status: 'PENDING_SCHEDULING' }); }
  performanceReview(id: string): Promise<PerformanceReviewDetail> { return this.repo.performanceReview(parse(uuidSchema, id)); }
  /** Schedules a pending review, or moves a scheduled one: the same meeting in the meetings engine (never a second one). */
  scheduleReview(id: string, body: unknown): Promise<TelecallerWeekRow> {
    const i = parse(performanceReviewScheduleSchema, body);
    return this.repo.scheduleReview(parse(uuidSchema, id), new Date(i.startsAt).toISOString(), false, i.note ?? null);
  }
  cancelReview(id: string, body: unknown): Promise<TelecallerWeekRow> {
    const i = parse(performanceReviewCancelSchema, body ?? {});
    return this.repo.scheduleReview(parse(uuidSchema, id), null, true, i.reason ?? null);
  }
  submitReviewReport(id: string, body: unknown): Promise<TelecallerProfile> {
    return this.repo.submitReviewReport(parse(uuidSchema, id), parse(performanceReviewReportSchema, body) as Record<string, unknown>);
  }
  createImprovementPlan(body: unknown): Promise<TelecallerProfile> { return this.repo.saveImprovementPlan(parse(improvementPlanCreateSchema, body) as Record<string, unknown>); }
  updateImprovementPlan(id: string, body: unknown): Promise<TelecallerProfile> {
    return this.repo.saveImprovementPlan({ ...(parse(improvementPlanUpdateSchema, body) as Record<string, unknown>), id: parse(uuidSchema, id) });
  }
  closeImprovementPlan(id: string, body: unknown): Promise<TelecallerProfile> {
    return this.repo.closeImprovementPlan(parse(uuidSchema, id), parse(improvementPlanCloseSchema, body).remarks);
  }
}
