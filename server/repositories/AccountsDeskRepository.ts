import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CustomerLedgerPage,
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
  GstRegisterPage,
  ManualIncomeEntry,
  ManualIncomePage,
  OtherHistoryEntry,
  OtherKind,
  OtherTransaction,
  OtherTransactionsPage
} from '../../shared/contracts.js';
import type { CustomerLedgerQuery, DeskExpenseBody, GstPaymentInput, GstRegisterQuery, ManualIncomeEditInput, ManualIncomeInput, OtherTransactionInput } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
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

  /**
   * Add (id null) or edit one manual income entry with its title, category, customer and document (20270423000100). Before that migration
   * runs, an addition is saved the round-2 way (title and category kept in the description) and an edit says the update is needed.
   */
  async saveManualIncome(id: string | null, e: ManualIncomeEditInput): Promise<ManualIncomeEntry> {
    const other = e.department === MANUAL_INCOME_OTHER;
    const r = await this.db.rpc('accounts_manual_income_save', {
      p_id: id,
      p_request: e.requestId,
      p_department: other ? null : e.department,
      p_other_name: other ? e.otherName ?? null : null,
      p_division: other ? null : e.division ?? null,
      p_title: e.title,
      p_customer: e.customerId ?? null,
      p_client_name: e.clientName ?? null,
      p_date: e.date,
      p_amount: e.amount,
      p_category: e.category,
      p_method: e.paymentMethod,
      p_description: e.description ?? null,
      p_reference: e.reference ?? null,
      p_document: e.documentId ?? null
    });
    if (missingFunction(r.error)) {
      if (id || !e.clientName) {
        throw new AppError('CONFLICT', 'Editing income and choosing a CRM customer need the latest database update (20270423000100). Ask the administrator to run it.');
      }
      const description = [`${e.title} (${e.category})`, e.description].filter(Boolean).join(' · ').slice(0, 500);
      return this.addManualIncome({ ...e, clientName: e.clientName, description, title: undefined, category: undefined, customerId: undefined, documentId: undefined });
    }
    return unwrap(r) as ManualIncomeEntry;
  }

  /** Client, payment method and side need 20270421000100 (accounts_manual_income_record); before it the database says it needs the update. */
  async addManualIncome(e: ManualIncomeInput): Promise<ManualIncomeEntry> {
    const other = e.department === MANUAL_INCOME_OTHER;
    if (!e.clientName) throw new AppError('VALIDATION_ERROR', 'Choose the customer or type the payer name.');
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
    const h = unwrap(await this.db.rpc('accounts_desk_customer_history', { p_customer: customerId })) as DeskCustomerHistory;
    // (20270504000100) the address, where recorded; before that migration the history simply has none
    const a = await this.db.rpc('accounts_customer_address', { p_customer: customerId });
    if (!a.error && a.data) h.customer = { ...h.customer, address: (a.data as { address: string | null }).address, city: (a.data as { city: string | null }).city };
    return h;
  }

  // ---- (20270422000100) Other transactions, supporting documents, the GST register and the Customers ledger. Before that migration runs the
  //      database has none of these functions: the screens say so instead of showing an empty list as if there were nothing.

  private needsUpdate(error: { code?: string; message?: string } | null): void {
    if (missingFunction(error)) throw new AppError('CONFLICT', 'This section needs the latest database update (20270422000100). Ask the administrator to run it.');
  }

  async otherSave(id: string | null, t: OtherTransactionInput): Promise<OtherTransaction> {
    const args = {
      p_kind: t.kind,
      p_id: id,
      p_request: t.requestId,
      p_title: t.title,
      p_date: t.date,
      p_amount: t.amount,
      p_category: t.category,
      p_method: t.paymentMethod,
      p_description: t.description ?? null,
      p_reference: t.reference ?? null,
      p_document: t.documentId ?? null
    };
    // Received From / Paid To (20270423000100): the 12-argument function; without the party (older screens) or before that migration, the
    // 11-argument one (the stored party is kept)
    if (t.party !== undefined) {
      const withParty = await this.db.rpc('accounts_other_save', { ...args, p_party: t.party ?? null });
      if (!missingFunction(withParty.error)) return unwrap(withParty) as OtherTransaction;
    }
    const r = await this.db.rpc('accounts_other_save', args);
    this.needsUpdate(r.error);
    return unwrap(r) as OtherTransaction;
  }

  /** (20270428000200) The Other card's name; 'Other' before the migration or before it was renamed */
  async otherLabel(): Promise<string> {
    const r = await this.db.rpc('accounts_other_label');
    if (missingFunction(r.error)) return 'Other';
    return unwrap(r) as string;
  }

  async otherLabelSave(label: string): Promise<string> {
    const r = await this.db.rpc('accounts_other_label_save', { p_label: label });
    if (missingFunction(r.error)) throw new AppError('CONFLICT', 'Renaming needs the latest database update (20270428000200). Ask the administrator to run it.');
    return unwrap(r) as string;
  }

  async otherTransactions(q: { kind?: OtherKind; search?: string; from?: string; to?: string; page: number; pageSize: number }): Promise<OtherTransactionsPage> {
    const r = await this.db.rpc('accounts_other_transactions', {
      p_kind: q.kind ?? null,
      p_search: q.search ?? null,
      p_from: q.from ?? null,
      p_to: q.to ?? null,
      p_page: q.page,
      p_page_size: q.pageSize
    });
    this.needsUpdate(r.error);
    return unwrap(r) as OtherTransactionsPage;
  }

  async otherHistory(kind: OtherKind, id: string): Promise<OtherHistoryEntry[]> {
    const r = await this.db.rpc('accounts_other_history', { p_kind: kind, p_id: id });
    this.needsUpdate(r.error);
    return unwrap(r) as OtherHistoryEntry[];
  }

  async documentBeginUpload(fileName: string, mimeType: string, sizeBytes: number): Promise<FinanceDocumentRow> {
    const r = await this.db.rpc('finance_document_begin_upload', { p_file_name: fileName, p_mime: mimeType, p_size: sizeBytes });
    this.needsUpdate(r.error);
    return unwrap(r) as FinanceDocumentRow;
  }

  async documentPending(id: string): Promise<FinanceDocumentRow> {
    return unwrap(await this.db.rpc('finance_document_pending_upload', { p_file: id })) as FinanceDocumentRow;
  }

  async documentComplete(id: string, size: number, etag: string | null): Promise<{ id: string; name: string; mime: string; size: number }> {
    return unwrap(await this.db.rpc('finance_document_complete_upload', { p_file: id, p_size: size, p_etag: etag })) as { id: string; name: string; mime: string; size: number };
  }

  async documentAbort(id: string): Promise<void> {
    unwrap(await this.db.rpc('finance_document_abort_upload', { p_file: id }));
  }

  async documentDownload(id: string): Promise<FinanceDocumentRow> {
    const r = await this.db.rpc('finance_document_download', { p_file: id });
    this.needsUpdate(r.error);
    return unwrap(r) as FinanceDocumentRow;
  }

  async gstRegister(q: GstRegisterQuery): Promise<GstRegisterPage> {
    const r = await this.db.rpc('accounts_gst_register', {
      p_status: q.status ?? null,
      p_search: q.search ?? null,
      p_department: q.departmentId ?? null,
      p_division: q.division ?? null,
      p_from: q.from ?? null,
      p_to: q.to ?? null,
      p_page: q.page,
      p_page_size: q.pageSize
    });
    this.needsUpdate(r.error);
    return unwrap(r) as GstRegisterPage;
  }

  async customerLedger(q: CustomerLedgerQuery): Promise<CustomerLedgerPage> {
    const r = await this.db.rpc('accounts_customer_ledger', {
      p_search: q.search ?? null,
      p_department: q.departmentId ?? null,
      p_division: q.division ?? null,
      p_status: q.status ?? null,
      p_from: q.from ?? null,
      p_to: q.to ?? null,
      p_page: q.page,
      p_page_size: q.pageSize
    });
    this.needsUpdate(r.error);
    return unwrap(r) as CustomerLedgerPage;
  }
}

/** A row of public.finance_documents (a supporting document of an Other transaction). */
export interface FinanceDocumentRow {
  id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  status: string;
  storage_bucket: string;
  storage_path: string;
  storage_provider: 'SUPABASE' | 'R2' | null;
}
