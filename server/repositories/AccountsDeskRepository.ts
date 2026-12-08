import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DeskCustomerHistory,
  DeskCustomersPage,
  DeskDepartmentIncome,
  DeskExpenseCategories,
  DeskExpensesPage,
  DeskFinanceSummary,
  DeskFinanceTrend,
  GstDashboardPage,
  GstHistory,
  GstListPage,
  ManualIncomeEntry,
  ManualIncomePage
} from '../../shared/contracts.js';
import type { DeskExpenseBody, GstPaymentInput, ManualIncomeInput } from '../../shared/validation.js';
import { MANUAL_INCOME_OTHER } from '../../shared/validation.js';
import { randomUUID } from 'node:crypto';
import { unwrap } from './base.js';

/** PostgREST answers PGRST202 when the database does not have a function (or that set of arguments) yet: the migration has not run. */
const missingFunction = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''));

/** The authorised accountant's desk. Every call is a database function that checks private.require_accounts_desk() itself. */
export class AccountsDeskRepository {
  constructor(private readonly db: SupabaseClient) {}

  async isDesk(): Promise<boolean> {
    return Boolean(unwrap(await this.db.rpc('accounts_desk_me')));
  }

  async summary(q: { from?: string; to?: string }): Promise<DeskFinanceSummary> {
    return unwrap(await this.db.rpc('accounts_desk_finance_summary', { p_from: q.from ?? null, p_to: q.to ?? null })) as DeskFinanceSummary;
  }

  async trend(months: number): Promise<DeskFinanceTrend> {
    return unwrap(await this.db.rpc('accounts_desk_finance_trend', { p_months: months })) as DeskFinanceTrend;
  }

  async departmentIncome(): Promise<DeskDepartmentIncome> {
    return unwrap(await this.db.rpc('accounts_desk_department_income')) as DeskDepartmentIncome;
  }

  async manualIncome(q: { target?: string; search?: string; from?: string; to?: string; includeVoid?: boolean; page: number; pageSize: number }): Promise<ManualIncomePage> {
    return unwrap(
      await this.db.rpc('accounts_manual_income_list', {
        p_target: q.target ?? null,
        p_search: q.search ?? null,
        p_from: q.from ?? null,
        p_to: q.to ?? null,
        p_include_void: q.includeVoid ?? false,
        p_page: q.page,
        p_page_size: q.pageSize
      })
    ) as ManualIncomePage;
  }

  /** Client, payment method and side need 20270421000100 (accounts_manual_income_record); before it the database says it needs the update. */
  async addManualIncome(e: ManualIncomeInput): Promise<ManualIncomeEntry> {
    const other = e.department === MANUAL_INCOME_OTHER;
    const r = await this.db.rpc('accounts_manual_income_record', {
      p_request: e.requestId,
      p_department: other ? null : e.department,
      p_other_name: other ? e.otherName ?? null : null,
      p_date: e.date,
      p_amount: e.amount,
      p_payment_method: e.paymentMethod,
      p_client_name: e.clientName,
      p_division: other ? null : e.division ?? null,
      p_description: e.description ?? null,
      p_reference: e.reference ?? null
    });
    // before 20270421000100 runs: save with the function that has always done it (the client name as the source; side and method are kept
    // in the description so nothing typed is lost)
    if (missingFunction(r.error)) {
      const extra = [e.division ? `Side: ${e.division === 'SALES' ? 'Sales' : 'Support'}` : null, `Method: ${e.paymentMethod}`].filter(Boolean).join(' · ');
      return unwrap(
        await this.db.rpc('accounts_manual_income_add', {
          p_request: e.requestId,
          p_department: other ? null : e.department,
          p_other_name: other ? e.otherName ?? null : null,
          p_date: e.date,
          p_amount: e.amount,
          p_source: (e.source ?? e.clientName).slice(0, 80),
          p_description: [e.description, extra].filter(Boolean).join(' · ').slice(0, 500),
          p_reference: e.reference ?? null
        })
      ) as ManualIncomeEntry;
    }
    return unwrap(r) as ManualIncomeEntry;
  }

  async voidManualIncome(id: string, reason: string): Promise<void> {
    unwrap(await this.db.rpc('accounts_manual_income_void', { p_id: id, p_reason: reason }));
  }

  async expenseCategories(): Promise<DeskExpenseCategories> {
    return unwrap(await this.db.rpc('accounts_desk_expense_categories')) as DeskExpenseCategories;
  }

  async expenses(q: { departmentId?: string; division?: string; other?: boolean; search?: string; page: number; pageSize: number }): Promise<DeskExpensesPage> {
    const args = { p_department: q.departmentId ?? null, p_division: q.division ?? null, p_search: q.search ?? null, p_page: q.page, p_page_size: q.pageSize };
    // the Other filter needs 20270421000100; without it the list is called exactly as before
    return unwrap(await this.db.rpc('accounts_desk_expenses', q.other ? { ...args, p_other: true } : args)) as DeskExpensesPage;
  }

  async setExpenseSide(id: string, division: string | null): Promise<void> {
    unwrap(await this.db.rpc('accounts_desk_set_expense_side', { p_id: id, p_division: division }));
  }

  /** The expense and its Sales / Support side (or Other) in one transaction (the existing split rules apply). No department rows = company-wide. */
  async addExpense(b: DeskExpenseBody): Promise<{ id: string }> {
    const e = b.expense;
    const args = {
      p_request: e.requestId ?? randomUUID(),
      p_date: e.date,
      p_description: e.description,
      p_category: e.category,
      p_amount: e.amount,
      p_status: e.status,
      p_notes: e.notes ?? null,
      p_allocations: b.other ? [] : e.allocations ?? (e.departmentId ? [{ departmentId: e.departmentId, amount: e.amount }] : []),
      p_division: b.other ? null : b.division
    };
    // Other needs 20270421000100 (accounts_desk_record_expense); a department expense uses the function that has always done it
    if (b.other) return unwrap(await this.db.rpc('accounts_desk_record_expense', { ...args, p_other: true })) as { id: string };
    return unwrap(await this.db.rpc('accounts_desk_add_expense', args)) as { id: string };
  }

  async updateExpense(id: string, b: DeskExpenseBody): Promise<void> {
    const e = b.expense;
    const args = {
      p_id: id,
      p_date: e.date,
      p_description: e.description,
      p_category: e.category,
      p_amount: e.amount,
      p_status: e.status,
      p_notes: e.notes ?? null,
      p_allocations: b.other ? [] : e.allocations ?? (e.departmentId ? [{ departmentId: e.departmentId, amount: e.amount }] : []),
      p_division: b.other ? null : b.division
    };
    // accounts_desk_edit_expense also moves an expense to / from Other; before 20270421000100 a department edit falls back to the old function
    const r = await this.db.rpc('accounts_desk_edit_expense', { ...args, p_other: !!b.other });
    if (missingFunction(r.error) && !b.other) {
      unwrap(await this.db.rpc('accounts_desk_update_expense', args));
      return;
    }
    unwrap(r);
  }

  async gstInvoices(q: { status?: string; search?: string; departmentId?: string; from?: string; to?: string; page: number; pageSize: number }): Promise<GstDashboardPage> {
    return unwrap(
      await this.db.rpc('accounts_gst_invoices', {
        p_status: q.status ?? null,
        p_search: q.search ?? null,
        p_department: q.departmentId ?? null,
        p_from: q.from ?? null,
        p_to: q.to ?? null,
        p_page: q.page,
        p_page_size: q.pageSize
      })
    ) as GstDashboardPage;
  }

  async gstList(q: { status?: string; search?: string; from?: string; to?: string; customerId?: string; page: number; pageSize: number }): Promise<GstListPage> {
    return unwrap(
      await this.db.rpc('accounts_gst_list', {
        p_status: q.status ?? null,
        p_search: q.search ?? null,
        p_from: q.from ?? null,
        p_to: q.to ?? null,
        p_customer: q.customerId ?? null,
        p_page: q.page,
        p_page_size: q.pageSize
      })
    ) as GstListPage;
  }

  async gstHistory(invoiceId: string): Promise<GstHistory> {
    return unwrap(await this.db.rpc('accounts_gst_history', { p_invoice: invoiceId })) as GstHistory;
  }

  async recordGstPayment(invoiceId: string, p: GstPaymentInput): Promise<{ id: string; replayed: boolean }> {
    return unwrap(
      await this.db.rpc('accounts_gst_record_payment', {
        p_request: p.requestId,
        p_invoice: invoiceId,
        p_amount: p.amount,
        p_paid_on: p.paidOn,
        p_reference: p.reference ?? null,
        p_note: p.note ?? null
      })
    ) as { id: string; replayed: boolean };
  }

  async voidGstPayment(id: string, reason: string): Promise<void> {
    unwrap(await this.db.rpc('accounts_gst_void_payment', { p_id: id, p_reason: reason }));
  }

  async customers(q: { search?: string; filter?: string; page: number; pageSize: number }): Promise<DeskCustomersPage> {
    return unwrap(
      await this.db.rpc('accounts_desk_customers', { p_search: q.search ?? null, p_filter: q.filter ?? null, p_page: q.page, p_page_size: q.pageSize })
    ) as DeskCustomersPage;
  }

  async customerHistory(customerId: string): Promise<DeskCustomerHistory> {
    return unwrap(await this.db.rpc('accounts_desk_customer_history', { p_customer: customerId })) as DeskCustomerHistory;
  }
}
