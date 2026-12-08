import type {
  DeskCustomerHistory,
  DeskCustomersPage,
  DeskDepartmentIncome,
  DeskExpenseCategories,
  DeskExpensesPage,
  DeskFinanceSummary,
  DeskFinanceTrend,
  FinanceEmailAddresses,
  GstDashboardPage,
  GstHistory,
  GstListPage,
  ManualIncomeEntry,
  ManualIncomePage
} from '../../shared/contracts.js';
import {
  deskCustomersQuerySchema,
  deskExpenseBodySchema,
  deskExpenseSideSchema,
  deskExpensesQuerySchema,
  financeSummaryQuerySchema,
  gstInvoicesQuerySchema,
  gstListQuerySchema,
  gstPaymentSchema,
  manualIncomeQuerySchema,
  manualIncomeSchema,
  trendQuerySchema,
  uuidSchema,
  voidReasonSchema
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { AppError } from '../http/errors.js';
import { automationSettings, clientEmailSettings, liveChannels } from '../automations/config.js';
import type { AccountsDeskRepository } from '../repositories/AccountsDeskRepository.js';

/**
 * The authorised accountant's desk (docs/ACCOUNTS_DESK.md): manual income, the finance e-mail address, Sales / Support expenses, GST tracking
 * and customer purchase history. The database refuses everyone else; the e-mail address (which lives in the server's settings, not in the
 * database) is shown only after the database has confirmed the caller.
 */
export class AccountsDeskService {
  constructor(private readonly repo: AccountsDeskRepository) {}

  me(): Promise<{ desk: boolean }> {
    return this.repo.isDesk().then(desk => ({ desk }));
  }

  summary(query: unknown): Promise<DeskFinanceSummary> {
    const q = parse(financeSummaryQuerySchema, query ?? {});
    return this.repo.summary({ from: q.from, to: q.to });
  }

  trend(query: unknown): Promise<DeskFinanceTrend> {
    return this.repo.trend(parse(trendQuerySchema, query ?? {}).months);
  }

  departmentIncome(): Promise<DeskDepartmentIncome> {
    return this.repo.departmentIncome();
  }

  manualIncome(query: unknown): Promise<ManualIncomePage> {
    return this.repo.manualIncome(parse(manualIncomeQuerySchema, query ?? {}));
  }

  addManualIncome(body: unknown): Promise<ManualIncomeEntry> {
    return this.repo.addManualIncome(parse(manualIncomeSchema, body));
  }

  async voidManualIncome(id: string, body: unknown): Promise<void> {
    await this.repo.voidManualIncome(parse(uuidSchema, id), parse(voidReasonSchema, body).reason);
  }

  /** The sender addresses of the finance e-mails, from the server's e-mail settings (the same functions that send them). */
  async financeEmail(): Promise<FinanceEmailAddresses> {
    if (!(await this.repo.isDesk())) {
      throw new AppError('FORBIDDEN', "This section is only available on the authorised accountant's dashboard.");
    }
    const s = automationSettings();
    const client = clientEmailSettings(s);
    return {
      financeFrom: s.email.fromEmail,
      financeFromName: s.email.fromName,
      invoicesFrom: client.email.fromEmail,
      invoicesFromName: client.email.fromName,
      replyTo: client.email.replyTo,
      live: s.mode === 'live' && liveChannels(s).includes('EMAIL')
    };
  }

  expenseCategories(): Promise<DeskExpenseCategories> {
    return this.repo.expenseCategories();
  }

  expenses(query: unknown): Promise<DeskExpensesPage> {
    return this.repo.expenses(parse(deskExpensesQuerySchema, query ?? {}));
  }

  async setExpenseSide(id: string, body: unknown): Promise<void> {
    await this.repo.setExpenseSide(parse(uuidSchema, id), parse(deskExpenseSideSchema, body).division);
  }

  addExpense(body: unknown): Promise<{ id: string }> {
    return this.repo.addExpense(parse(deskExpenseBodySchema, body));
  }

  async updateExpense(id: string, body: unknown): Promise<void> {
    await this.repo.updateExpense(parse(uuidSchema, id), parse(deskExpenseBodySchema, body));
  }

  gstInvoices(query: unknown): Promise<GstDashboardPage> {
    return this.repo.gstInvoices(parse(gstInvoicesQuerySchema, query ?? {}));
  }

  gstList(query: unknown): Promise<GstListPage> {
    return this.repo.gstList(parse(gstListQuerySchema, query ?? {}));
  }

  gstHistory(invoiceId: string): Promise<GstHistory> {
    return this.repo.gstHistory(parse(uuidSchema, invoiceId));
  }

  recordGstPayment(invoiceId: string, body: unknown): Promise<{ id: string; replayed: boolean }> {
    return this.repo.recordGstPayment(parse(uuidSchema, invoiceId), parse(gstPaymentSchema, body));
  }

  async voidGstPayment(id: string, body: unknown): Promise<void> {
    await this.repo.voidGstPayment(parse(uuidSchema, id), parse(voidReasonSchema, body).reason);
  }

  customers(query: unknown): Promise<DeskCustomersPage> {
    return this.repo.customers(parse(deskCustomersQuerySchema, query ?? {}));
  }

  customerHistory(customerId: string): Promise<DeskCustomerHistory> {
    return this.repo.customerHistory(parse(uuidSchema, customerId));
  }
}
