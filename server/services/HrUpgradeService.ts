import type { AttendanceExportPage, AttendanceStatement, AttendanceStatementOptions, OfficeHoliday, ReviewDetail, ReviewList, ReviewQueue } from '../../shared/hrUpgrade.js';
import { attendanceExportSchema, attendanceStatementSchema, biometricIdSchema, holidayQuerySchema, holidaySchema, reviewConfirmSchema, reviewDecisionSchema, reviewEvaluationSchema, reviewExtendSchema, reviewListQuerySchema, reviewReassignSchema,
  reviewReturnSchema, tcCancelSchema, tcListQuerySchema, tcPlanCloseSchema, tcPlanCreateSchema, tcPlanUpdateSchema, tcPolicySchema, tcProfileQuerySchema, tcRecalcSchema, tcReportSchema,
  tcReviewListQuerySchema, tcScheduleSchema, tcTargetSchema, tcTargetUpdateSchema } from '../../shared/hrUpgrade.js';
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
  /**
   * HR's Confirm button (HR-only confirmation). The database confirms the existing cycle and queues the confirmation e-mails; they are sent right
   * here, as the decision does. A repeated press changes nothing and sends nothing.
   */
  async confirmEmployee(id: string, body: unknown): Promise<ReviewDetail & { duplicate?: boolean }> {
    const cycleId = parse(uuidSchema, id);
    const i = parse(reviewConfirmSchema, body ?? {});
    const detail = await this.repo.confirmCycle(cycleId, i.note?.trim() || null);
    if (detail.duplicate) return detail;
    let notice: string | undefined;
    try {
      notice = (await this.sendCycle(cycleId)).note;
    } catch {
      notice = 'The confirmation e-mail could not be sent just now. It stays queued and goes out with the next automatic run.';
    }
    // one's own confirmation (20270717000100): the review itself stays closed to them, so the saved row is the answer
    const fresh = detail.self ? detail : await this.repo.review(cycleId);
    return notice ? { ...fresh, notice } : fresh;
  }
  /**
   * HR's Extend button. The database extends the probation (new date, history, audit) and queues one e-mail to the employee with the revised date; the
   * e-mail is sent right here, through the same sender as the confirmation e-mail. A repeated press changes nothing and sends nothing.
   */
  async extendEmployee(id: string, body: unknown): Promise<ReviewDetail & { duplicate?: boolean }> {
    const cycleId = parse(uuidSchema, id);
    const i = parse(reviewExtendSchema, body ?? {});
    const detail = await this.repo.extendCycle(cycleId, i.days ?? null, i.newDate ?? null, i.reason, i.expectedEnd ?? null);
    if (detail.duplicate) return detail;
    let notice: string | undefined;
    try {
      notice = (await this.sendCycle(cycleId)).note?.replace('the confirmation e-mail', 'the extension e-mail');
    } catch {
      notice = 'The extension e-mail could not be sent just now. It stays queued and goes out with the next automatic run.';
    }
    return notice ? { ...detail, notice } : detail;
  }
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
  // Phase 3: Telecaller performance (the database decides who sees which Telecaller and who may change targets, the policy, meetings and reports)
  tcList(query: unknown) { return this.repo.tcList(parse(tcListQuerySchema, query ?? {})); }
  tcProfile(profileId: string, query: unknown) { return this.repo.tcProfile(parse(uuidSchema, profileId), parse(tcProfileQuerySchema, query ?? {}).weeks ?? 12); }
  tcTargets() { return this.repo.tcTargets(); }
  tcSetTarget(body: unknown) { return this.repo.tcSetTarget(parse(tcTargetSchema, body)); }
  tcPolicy() { return this.repo.tcPolicy(); }
  tcSetPolicy(body: unknown) { return this.repo.tcSetPolicy(parse(tcPolicySchema, body)); }
  tcRecalculate(id: string, body: unknown) { return this.repo.tcRecalculate(parse(uuidSchema, id), parse(tcRecalcSchema, body).reason); }
  tcSchedule(id: string, body: unknown) {
    const i = parse(tcScheduleSchema, body);
    return this.repo.tcSchedule(parse(uuidSchema, id), i.startsAt ?? null, i.cancel, i.note?.trim() || null);
  }
  tcReport(id: string, body: unknown) { return this.repo.tcReport(parse(uuidSchema, id), parse(tcReportSchema, body)); }
  tcClosePlan(id: string, body: unknown) { return this.repo.tcClosePlan(parse(uuidSchema, id), parse(tcPlanCloseSchema, body).remarks); }
  /** the signed-in Telecaller's own figures (anyone else: not found) */
  tcMine() { return this.repo.tcMine(); }
  tcUpdateTarget(id: string, body: unknown) { return this.repo.tcUpdateTarget(parse(uuidSchema, id), parse(tcTargetUpdateSchema, body)); }
  tcReviews(query: unknown) { return this.repo.tcReviews(parse(tcReviewListQuerySchema, query ?? {})); }
  /** HR's Pending scheduling queue */
  tcPendingReviews() { return this.repo.tcReviews({ status: 'PENDING_SCHEDULING' }); }
  tcReview(id: string) { return this.repo.tcReview(parse(uuidSchema, id)); }
  /** cancels a scheduled meeting (the same meeting in the meetings engine) or withdraws a request still waiting for a time */
  tcCancel(id: string, body: unknown) { return this.repo.tcSchedule(parse(uuidSchema, id), null, true, parse(tcCancelSchema, body ?? {}).reason?.trim() || null); }
  tcCreatePlan(body: unknown) { return this.repo.tcSavePlan(parse(tcPlanCreateSchema, body)); }
  tcUpdatePlan(id: string, body: unknown) { return this.repo.tcSavePlan({ ...parse(tcPlanUpdateSchema, body), id: parse(uuidSchema, id) }); }
}
