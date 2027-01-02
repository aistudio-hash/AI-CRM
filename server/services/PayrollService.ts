import type { PayrollAdjustment, PayrollPerson, PayrollStatement } from '../../shared/contracts.js';
import {
  paidLeaveExpirySchema, payrollAdjustmentSchema, payrollBatchSchema, payrollCorrectionSchema, payrollDayReviewSchema, payrollDaysQuerySchema, payrollDecisionSchema,
  payrollHistoryQuerySchema, payrollLastDaySchema, payrollMonthQuerySchema, payrollPaymentSchema, payrollQuerySchema, payrollReasonSchema, payrollSalarySchema,
  payrollSandwichSchema, payrollSettingsSchema, uuidSchema
} from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { PayrollRepository } from '../repositories/PayrollRepository.js';

// pdf-lib is loaded only when a statement is actually drawn
const statementPdf = () => import('../payroll/statement.js');

/** Salary and payroll: the shapes are checked here, the person and every figure in the database (docs/SALARY_PAYROLL.md). */
export class PayrollService {
  constructor(private readonly repo: PayrollRepository) {}

  settings() { return this.repo.settings(); }
  saveSettings(body: unknown) { return this.repo.saveSettings(parse(payrollSettingsSchema, body)); }
  paidLeaveExpiry(body: unknown) { return this.repo.paidLeaveExpiry(parse(paidLeaveExpirySchema, body)); }

  salaries(query: unknown) { const q = parse(payrollQuerySchema, query); return this.repo.salaries(q.search, q.departmentId); }
  salaryHistory(id: string) { return this.repo.salaryHistory(parse(uuidSchema, id)); }
  setSalary(id: string, body: unknown) { return this.repo.setSalary(parse(uuidSchema, id), parse(payrollSalarySchema, body)); }
  report(query: unknown) { return this.repo.report(parse(payrollQuerySchema, query)); }
  employeeMonth(id: string, query: unknown) { return this.repo.employeeMonth(parse(uuidSchema, id), parse(payrollMonthQuerySchema, query).month); }
  finalise(body: unknown) { const i = parse(payrollBatchSchema, body); return this.repo.finalise(i.month, i.profileIds); }
  addAdjustment(id: string, body: unknown) { return this.repo.addAdjustment(parse(uuidSchema, id), parse(payrollAdjustmentSchema, body)); }
  decideAdjustment(id: string, body: unknown) { const i = parse(payrollDecisionSchema, body); return this.repo.decideAdjustment(parse(uuidSchema, id), i.approve, i.note); }
  recordPayment(id: string, body: unknown) { return this.repo.recordPayment(parse(uuidSchema, id), parse(payrollPaymentSchema, body)); }
  voidPayment(id: string, body: unknown) { return this.repo.voidPayment(parse(uuidSchema, id), parse(payrollReasonSchema, body).reason); }
  history(query: unknown) { return this.repo.history(parse(payrollHistoryQuerySchema, query).months); }

  hrMonth(query: unknown) { return this.repo.hrMonth(parse(payrollQuerySchema, query)); }
  hrEmployee(id: string, query: unknown) { return this.repo.hrEmployee(parse(uuidSchema, id), parse(payrollMonthQuerySchema, query).month); }
  reviewDay(id: string, body: unknown) { return this.repo.reviewDay(parse(uuidSchema, id), parse(payrollDayReviewSchema, body)); }
  correctAttendance(id: string, body: unknown) { return this.repo.correctAttendance(parse(uuidSchema, id), parse(payrollCorrectionSchema, body)); }
  decideSandwich(id: string, body: unknown) { return this.repo.decideSandwich(parse(uuidSchema, id), parse(payrollSandwichSchema, body)); }
  setLastDay(id: string, body: unknown) { return this.repo.setLastDay(parse(uuidSchema, id), parse(payrollLastDaySchema, body)); }
  verify(body: unknown) { const i = parse(payrollBatchSchema, body); return this.repo.verify(i.month, i.profileIds); }

  mySalary(query: unknown) { return this.repo.mySalary(parse(payrollMonthQuerySchema, query).month); }
  myDays(query: unknown) { const q = parse(payrollDaysQuerySchema, query); return this.repo.myDays(q.from, q.to); }

  /** The salary statement as a PDF: the employee's own, or any employee's for Accounts. The figures are the database's. */
  async myStatement(query: unknown) {
    const w = await this.mySalary(query);
    if (!w.active) throw new AppError('CONFLICT', 'Salary statements are not available yet.');
    return this.draw(w.person, w.statement, w.adjustmentItems);
  }
  async statement(id: string, query: unknown) {
    const m = await this.employeeMonth(id, query);
    return this.draw(m, m, m.adjustmentItems.filter(a => a.status === 'APPROVED'));
  }
  private async draw(person: PayrollPerson, s: PayrollStatement, adjustments: Pick<PayrollAdjustment, 'category' | 'amount' | 'description'>[]) {
    const bytes = await (await statementPdf()).renderSalaryStatement(person, s, adjustments);
    return { fileName: `Salary-${person.employeeCode.replace(/[^A-Za-z0-9-]/g, '')}-${s.month.slice(0, 7)}.pdf`, contentBase64: Buffer.from(bytes).toString('base64') };
  }
}
