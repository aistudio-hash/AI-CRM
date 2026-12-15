import type {
  ClientDocumentUrl,
  CustomerLedgerPage,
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
  FinanceDocumentUploadTicket,
  GstRegisterPage,
  ManualIncomeEntry,
  ManualIncomePage,
  OtherHistoryEntry,
  OtherTransaction,
  OtherTransactionsPage
} from '../../shared/contracts.js';
import {
  clientFileQuerySchema,
  customerLedgerQuerySchema,
  deskCustomersQuerySchema,
  deskExpenseBodySchema,
  deskExpenseSideSchema,
  deskExpensesQuerySchema,
  financeDocumentUploadSchema,
  financeSummaryQuerySchema,
  gstInvoicesQuerySchema,
  gstRegisterQuerySchema,
  gstListQuerySchema,
  gstPaymentSchema,
  manualIncomeEditSchema,
  manualIncomeQuerySchema,
  manualIncomeSchema,
  otherKindSchema,
  otherTransactionSchema,
  otherTransactionsQuerySchema,
  otherLabelSchema,
  trendQuerySchema,
  uuidSchema,
  voidReasonSchema
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { AppError } from '../http/errors.js';
import { automationSettings, clientEmailSettings, liveChannels } from '../automations/config.js';
import type { AccountsDeskRepository, FinanceDocumentRow } from '../repositories/AccountsDeskRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

/** A supporting document is opened through a link that works for 2 minutes. */
const FILE_URL_TTL_SECONDS = 120;
const DOCUMENT_TABLE = 'finance_documents';

/**
 * The authorised accountant's desk (docs/ACCOUNTS_DESK.md): manual income, the finance e-mail address, Sales / Support expenses, GST tracking
 * and customer purchase history. The database refuses everyone else; the e-mail address (which lives in the server's settings, not in the
 * database) is shown only after the database has confirmed the caller.
 */
export class AccountsDeskService {
  constructor(
    private readonly repo: AccountsDeskRepository,
    private readonly storage?: StorageRepository
  ) {}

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

  /** The Add Income form (20270423000100) sends a title and a category: it is checked as a whole entry; older screens as before. */
  addManualIncome(body: unknown): Promise<ManualIncomeEntry> {
    const b = (body ?? {}) as Record<string, unknown>;
    if (b.title !== undefined || b.category !== undefined) return this.repo.saveManualIncome(null, parse(manualIncomeEditSchema, body));
    return this.repo.addManualIncome(parse(manualIncomeSchema, body));
  }

  /** Edit a manual income entry (any field, the amount included); the database locks it, checks it again and audits before / after. */
  editManualIncome(id: string, body: unknown): Promise<ManualIncomeEntry> {
    return this.repo.saveManualIncome(parse(uuidSchema, id), parse(manualIncomeEditSchema, body));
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

  // ---- (20270422000100) Other transactions: add, edit, list and their audit history; the supporting document upload

  addOther(body: unknown): Promise<OtherTransaction> {
    return this.repo.otherSave(null, parse(otherTransactionSchema, body));
  }

  async updateOther(kind: string, id: string, body: unknown): Promise<OtherTransaction> {
    const k = parse(otherKindSchema, (kind || '').toUpperCase());
    const t = parse(otherTransactionSchema, body);
    if (t.kind !== k) throw new AppError('VALIDATION_ERROR', 'An income entry cannot be changed into an expense (or the other way): add a new one instead.');
    return this.repo.otherSave(parse(uuidSchema, id), t);
  }

  otherLabel(): Promise<string> {
    return this.repo.otherLabel();
  }

  otherLabelSave(body: unknown): Promise<string> {
    return this.repo.otherLabelSave(parse(otherLabelSchema, body).label);
  }

  otherTransactions(query: unknown): Promise<OtherTransactionsPage> {
    return this.repo.otherTransactions(parse(otherTransactionsQuerySchema, query ?? {}));
  }

  otherHistory(kind: string, id: string): Promise<OtherHistoryEntry[]> {
    return this.repo.otherHistory(parse(otherKindSchema, (kind || '').toUpperCase()), parse(uuidSchema, id));
  }

  private files(): StorageRepository {
    if (!this.storage) throw new AppError('INTERNAL', 'File storage is not available.');
    return this.storage;
  }

  /** Books the document in the database (it checks the accountant, the type and the size), then hands out the one signed upload for it. */
  async beginDocumentUpload(body: unknown): Promise<FinanceDocumentUploadTicket> {
    const i = parse(financeDocumentUploadSchema, body);
    const storage = this.files();
    const row = await this.repo.documentBeginUpload(i.fileName, i.mimeType, i.sizeBytes);
    try {
      const target = await storage.createUploadTarget(row.id, row.storage_bucket, row.storage_path, row.mime_type, DOCUMENT_TABLE);
      return {
        attachment: { id: row.id, name: row.file_name, mime: row.mime_type, size: Number(row.size_bytes) },
        bucket: row.storage_bucket,
        path: row.storage_path,
        provider: target.provider,
        token: target.token ?? '',
        ...(target.url ? { upload: { url: target.url, headers: target.headers ?? {} } } : {})
      };
    } catch (err) {
      await this.repo.documentAbort(row.id).catch(() => undefined);
      throw err;
    }
  }

  /** The browser says the file is stored: look at the stored object (exists, size, content matches its type), then finish. */
  async completeDocumentUpload(id: string): Promise<{ id: string; name: string; mime: string; size: number }> {
    const fileId = parse(uuidSchema, id);
    const storage = this.files();
    const row = await this.repo.documentPending(fileId);
    const object = await storage.inspectFile(row.storage_provider, row.storage_bucket, row.storage_path, row.mime_type);
    if (!object.exists) {
      await this.discardDocument(row);
      throw new AppError('VALIDATION_ERROR', 'The file did not finish uploading. Please try again.');
    }
    if (!object.matches) {
      await this.discardDocument(row);
      throw new AppError('VALIDATION_ERROR', 'The file content does not match its type. Please upload the original image or PDF.');
    }
    try {
      const done = await this.repo.documentComplete(fileId, object.size, object.etag);
      await storage.recordStored(fileId, row.storage_provider, { reference: object.reference, etag: object.etag }, DOCUMENT_TABLE);
      return done;
    } catch (err) {
      await this.discardDocument(row);
      throw err;
    }
  }

  async abortDocumentUpload(id: string): Promise<null> {
    const row = await this.repo.documentPending(parse(uuidSchema, id)).catch(() => null);
    if (row) await this.discardDocument(row);
    return null;
  }

  private async discardDocument(row: FinanceDocumentRow) {
    await this.repo.documentAbort(row.id).catch(() => undefined);
    await this.storage?.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => undefined);
  }

  /** A short-lived link, issued only after the database confirmed the accountant (and logged the view). */
  async documentUrl(id: string, query: unknown): Promise<ClientDocumentUrl> {
    const { action } = parse(clientFileQuerySchema, query ?? {});
    const row = await this.repo.documentDownload(parse(uuidSchema, id));
    const url = await this.files().signedDownloadUrl(row.storage_bucket, row.storage_path, FILE_URL_TTL_SECONDS, action === 'download' ? row.file_name : undefined, row.storage_provider);
    return { url, expiresInSeconds: FILE_URL_TTL_SECONDS, fileName: row.file_name };
  }

  // ---- (20270422000100) the GST register and the Customers ledger

  gstRegister(query: unknown): Promise<GstRegisterPage> {
    return this.repo.gstRegister(parse(gstRegisterQuerySchema, query ?? {}));
  }

  customerLedger(query: unknown): Promise<CustomerLedgerPage> {
    return this.repo.customerLedger(parse(customerLedgerQuerySchema, query ?? {}));
  }
}
