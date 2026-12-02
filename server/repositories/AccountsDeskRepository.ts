import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DeskCustomerHistory,
  DeskCustomersPage,
  DeskDepartmentIncome,
  DeskExpenseCategories,
  DeskExpensesPage,
  DeskFinanceSummary,
  DeskFinanceTrend,
  GstHistory,
  GstListPage,
  ManualIncomeEntry,
  ManualIncomePage
} from '../../shared/contracts.js';
import type { DeskExpenseBody, GstPaymentInput, ManualIncomeInput } from '../../shared/validation.js';
import { MANUAL_INCOME_OTHER } from '../../shared/validation.js';
import { randomUUID } from 'node:crypto';
import { unwrap } from './base.js';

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

  async addManualIncome(e: ManualIncomeInput): Promise<ManualIncomeEntry> {
    const other = e.department === MANUAL_INCOME_OTHER;
    return unwrap(
      await this.db.rpc('accounts_manual_income_add', {
        p_request: e.requestId,
        p_department: other ? null : e.department,
        p_other_name: other ? e.otherName ?? null : null,
        p_date: e.date,
        p_amount: e.amount,
        p_source: e.source,
        p_description: e.description ?? null,
        p_reference: e.reference ?? null
      })
    ) as ManualIncomeEntry;
  }

  async voidManualIncome(id: string, reason: string): Promise<void> {
    unwrap(await this.db.rpc('accounts_manual_income_void', { p_id: id, p_reason: reason }));
  }

  async expenseCategories(): Promise<DeskExpenseCategories> {
    return unwrap(await this.db.rpc('accounts_desk_expense_categories')) as DeskExpenseCategories;
  }

  async expenses(q: { departmentId?: string; division?: string; search?: string; page: number; pageSize: number }): Promise<DeskExpensesPage> {
    return unwrap(
      await this.db.rpc('accounts_desk_expenses', {
        p_department: q.departmentId ?? null,
        p_division: q.division ?? null,
        p_search: q.search ?? null,
        p_page: q.page,
        p_page_size: q.pageSize
      })
    ) as DeskExpensesPage;
  }

  async setExpenseSide(id: string, division: string | null): Promise<void> {
    unwrap(await this.db.rpc('accounts_desk_set_expense_side', { p_id: id, p_division: division }));
  }

  /** The expense and its Sales / Support side in one transaction (the existing split rules apply). No department rows = company-wide. */
  async addExpense(b: DeskExpenseBody): Promise<{ id: string }> {
    const e = b.expense;
    return unwrap(
      await this.db.rpc('accounts_desk_add_expense', {
        p_request: e.requestId ?? randomUUID(),
        p_date: e.date,
        p_description: e.description,
        p_category: e.category,
        p_amount: e.amount,
        p_status: e.status,
        p_notes: e.notes ?? null,
        p_allocations: e.allocations ?? (e.departmentId ? [{ departmentId: e.departmentId, amount: e.amount }] : []),
        p_division: b.division
      })
    ) as { id: string };
  }

  async updateExpense(id: string, b: DeskExpenseBody): Promise<void> {
    const e = b.expense;
    unwrap(
      await this.db.rpc('accounts_desk_update_expense', {
        p_id: id,
        p_date: e.date,
        p_description: e.description,
        p_category: e.category,
        p_amount: e.amount,
        p_status: e.status,
        p_notes: e.notes ?? null,
        p_allocations: e.allocations ?? (e.departmentId ? [{ departmentId: e.departmentId, amount: e.amount }] : []),
        p_division: b.division
      })
    );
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
