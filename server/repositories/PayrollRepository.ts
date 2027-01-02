import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  PaidLeavePolicy, PayrollBatchResult, PayrollDay, PayrollEmployeeMonth, PayrollHistoryMonth, PayrollHrEmployee, PayrollHrMonth, PayrollReport, PayrollSalaryList, PayrollSalaryRevision,
  PayrollSettings, SalaryWallet
} from '../../shared/contracts.js';
import { AppError } from '../http/errors.js';
import { unwrap } from './base.js';

/**
 * Salary and payroll (migration 20270720000200). Each call is one database function, made as the signed-in person: it checks who they are (Accounts, HR, the
 * Super Admin, or the employee for their own salary) and computes every figure. Nothing is calculated or decided here.
 */
export class PayrollRepository {
  constructor(private readonly db: SupabaseClient) {}
  private async rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    const result = await this.db.rpc(name, args);
    const locked = /^WALLET_LOCKED: (.+)$/s.exec(result.error?.message ?? '');
    if (locked) throw new AppError('FORBIDDEN', locked[1]);
    return unwrap(result) as T;
  }

  settings() { return this.rpc<PayrollSettings>('payroll_settings_get'); }
  saveSettings(i: { enabled: boolean; startMonth: string | null; sandwichEnabled: boolean; fullDayOut: string; morningHalfOut: string; approvalNote?: string | null }) {
    return this.rpc<PayrollSettings>('payroll_settings_set', { p_enabled: i.enabled, p_start_month: i.startMonth, p_sandwich: i.sandwichEnabled, p_full_day_out: i.fullDayOut,
      p_morning_half_out: i.morningHalfOut, p_note: i.approvalNote ?? null });
  }
  paidLeaveExpiry(i: { on: boolean; fromMonth: string | null }) { return this.rpc<PaidLeavePolicy>('paid_leave_expiry_set', { p_on: i.on, p_from_month: i.fromMonth }); }

  salaries(search?: string, departmentId?: string) { return this.rpc<PayrollSalaryList>('payroll_salary_list', { p_search: search || null, p_department: departmentId ?? null }); }
  salaryHistory(profileId: string) { return this.rpc<PayrollSalaryRevision[]>('payroll_salary_history', { p_profile: profileId }); }
  setSalary(profileId: string, i: { monthlySalary: number; effectiveFrom: string; reason?: string; requestId: string }) {
    return this.rpc<PayrollSalaryRevision[]>('payroll_salary_set', { p_profile: profileId, p_amount: i.monthlySalary, p_effective: i.effectiveFrom, p_reason: i.reason || null, p_request: i.requestId });
  }
  report(q: { month?: string; departmentId?: string; search?: string; export?: string }) {
    return this.rpc<PayrollReport>('payroll_report', { p_month: q.month ?? null, p_department: q.departmentId ?? null, p_search: q.search || null, p_export: q.export ?? null });
  }
  employeeMonth(profileId: string, month?: string) { return this.rpc<PayrollEmployeeMonth>('payroll_employee_month', { p_profile: profileId, p_month: month ?? null }); }
  finalise(month: string, profileIds: string[]) { return this.rpc<PayrollBatchResult>('payroll_finalise', { p_month: month, p_profiles: profileIds }); }
  addAdjustment(profileId: string, i: { month: string; category: string; amount: number; description: string; requestId: string }) {
    return this.rpc<PayrollEmployeeMonth>('payroll_adjustment_create', { p_profile: profileId, p_month: i.month, p_category: i.category, p_amount: i.amount, p_description: i.description, p_request: i.requestId });
  }
  decideAdjustment(id: string, approve: boolean, note?: string) { return this.rpc<PayrollEmployeeMonth>('payroll_adjustment_decide', { p_id: id, p_approve: approve, p_note: note || null }); }
  recordPayment(payrollId: string, i: { paidOn: string; method: string; reference?: string; note?: string; expectedAmount: number }) {
    return this.rpc<PayrollEmployeeMonth>('payroll_payment_record', { p_payroll: payrollId, p_paid_on: i.paidOn, p_method: i.method, p_reference: i.reference || null, p_note: i.note || null, p_expected: i.expectedAmount });
  }
  voidPayment(payrollId: string, reason: string) { return this.rpc<PayrollEmployeeMonth>('payroll_payment_void', { p_payroll: payrollId, p_reason: reason }); }
  history(months: number) { return this.rpc<PayrollHistoryMonth[]>('payroll_history', { p_months: months }); }

  hrMonth(q: { month?: string; departmentId?: string; search?: string }) {
    return this.rpc<PayrollHrMonth>('payroll_hr_month', { p_month: q.month ?? null, p_department: q.departmentId ?? null, p_search: q.search || null });
  }
  hrEmployee(profileId: string, month?: string) { return this.rpc<PayrollHrEmployee>('payroll_hr_employee', { p_profile: profileId, p_month: month ?? null }); }
  reviewDay(profileId: string, i: { day: string; classification: string; reason: string }) {
    return this.rpc<PayrollHrEmployee>('payroll_day_review', { p_profile: profileId, p_day: i.day, p_classification: i.classification, p_reason: i.reason });
  }
  correctAttendance(profileId: string, i: { day: string; punchIn: string; punchOut: string | null; reason: string }) {
    return this.rpc<PayrollHrEmployee>('payroll_attendance_correct', { p_profile: profileId, p_day: i.day, p_in: i.punchIn, p_out: i.punchOut, p_reason: i.reason });
  }
  decideSandwich(profileId: string, i: { day: string; approve: boolean; reason: string }) {
    return this.rpc<PayrollHrEmployee>('payroll_sandwich_decide', { p_profile: profileId, p_day: i.day, p_approve: i.approve, p_reason: i.reason });
  }
  setLastDay(profileId: string, i: { day: string | null; reason: string }) { return this.rpc<PayrollHrEmployee>('payroll_last_day_set', { p_profile: profileId, p_day: i.day, p_reason: i.reason }); }
  verify(month: string, profileIds: string[]) { return this.rpc<PayrollBatchResult>('payroll_attendance_verify', { p_month: month, p_profiles: profileIds }); }

  // the signed-in employee's own: no employee id exists in these two
  mySalary(month?: string) { return this.rpc<SalaryWallet>('my_salary_wallet', { p_month: month ?? null }); }
  myDays(from: string, to: string) { return this.rpc<PayrollDay[]>('my_salary_days', { p_from: from, p_to: to }); }
}
