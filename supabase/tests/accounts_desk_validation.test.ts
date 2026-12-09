// The Accounts desk forms (20270323000100) as the form and the API check them before the database checks them again: manual income (a
// department or Other with a name, an amount above zero, a date today or earlier, a source), a GST payment, and the Sales / Support side.
import { customerLedgerQuerySchema, deskExpenseBodySchema, deskExpensesQuerySchema, financeDocumentUploadSchema, gstInvoicesQuerySchema, gstPaymentSchema, gstRegisterQuerySchema, manualIncomeSchema, MANUAL_INCOME_OTHER,
  otherTransactionSchema, otherTransactionsQuerySchema, INCOME_CATEGORIES, manualIncomeEditSchema } from '../../shared/validation.js';

let passed = 0;
const check = (cond: boolean, name: string, extra?: unknown) => {
  if (!cond) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
  console.log('ok -', name);
};
const D = '00000000-0000-4000-8000-000000000001';
const R = '00000000-0000-4000-8000-0000000000aa';
const today = new Date().toISOString().slice(0, 10);
const mi = (o: Record<string, unknown> = {}) => manualIncomeSchema.safeParse({ department: D, date: today, amount: 1000, clientName: 'Asha Traders', paymentMethod: 'UPI', requestId: R, ...o });
const path = (r: { success: boolean; error?: { issues: { path: (string | number)[] }[] } }) => (r.success ? [] : r.error!.issues.map(i => String(i.path[0])));

check(mi().success, 'a department, client, method, amount and date are enough (the source is optional now)');
check(mi({ description: '', reference: '' }).success && mi({ description: '' }).data?.description === null, 'empty optional fields become null');
check(!mi({ department: '' }).success && path(mi({ department: '' })).includes('department'), 'the department is mandatory');
check(!mi({ department: 'Wabastore' }).success, 'a department is an id (or Other), never a typed name');
check(mi({ department: MANUAL_INCOME_OTHER, otherName: 'Consulting' }).success, 'Other with a name');
check(!mi({ department: MANUAL_INCOME_OTHER }).success && path(mi({ department: MANUAL_INCOME_OTHER })).includes('otherName'), 'Other needs its name');
check(!mi({ amount: 0 }).success && !mi({ amount: -10 }).success && !mi({ amount: 10.555 }).success, 'zero, negative and three-decimal amounts are refused');
check(mi({ amount: '250.50' }).data?.amount === 250.5, 'an amount typed in a form arrives as text');
check(!mi({ date: '2999-01-01' }).success && !mi({ date: '01/01/2026' }).success, 'a future or badly written date is refused');
check(!mi({ source: 'x' }).success && mi({ source: 'Bank transfer' }).success, 'a source, when an older screen sends one, still has at least 2 characters');
check(!mi({ clientName: '' }).success && path(mi({ clientName: 'x' })).includes('clientName'), 'the client name is required');
check(!mi({ paymentMethod: undefined }).success && !mi({ paymentMethod: 'BITCOIN' }).success && mi({ paymentMethod: 'BANK_TRANSFER' }).success, 'the payment method is one of the listed ones');
check(mi({ division: 'SALES' }).success && mi({ division: null }).success && !mi({ division: 'BOTH' }).success, 'Sales, Support or no side');
check(!mi({ department: MANUAL_INCOME_OTHER, otherName: 'Consulting', division: 'SALES' }).success, 'Other has no Sales or Support side');
check(!mi({ requestId: undefined }).success, 'every save carries its request id (a retry saves once)');
check(!mi({ createdBy: D }).success, 'the person is never part of the request');

const gp = (o: Record<string, unknown> = {}) => gstPaymentSchema.safeParse({ amount: 90, paidOn: today, requestId: R, ...o });
check(gp().success && gp({ reference: 'UTR123', note: 'first half' }).success, 'a GST payment: amount, date, optional reference');
check(!gp({ amount: 0 }).success && !gp({ paidOn: '2999-12-31' }).success && !gp({ invoiceId: D }).success, 'zero, a future date or an extra field are refused');

const exp = { date: today, description: 'Ads', category: 'Marketing', amount: 300, status: 'PAID', allocations: [{ departmentId: D, amount: 300 }] };
check(deskExpenseBodySchema.safeParse({ expense: exp, division: 'SALES' }).success && deskExpenseBodySchema.safeParse({ expense: exp, division: null }).success, 'an expense with Sales, Support or no side');
check(!deskExpenseBodySchema.safeParse({ expense: exp, division: 'BOTH' }).success, 'only Sales or Support');
check(!deskExpenseBodySchema.safeParse({ expense: { ...exp, allocations: [{ departmentId: D, amount: 200 }] }, division: 'SALES' }).success, 'the existing expense rules still apply (allocations add up)');
const otherExp = { date: today, description: 'Office rent', category: 'Rent', amount: 500, status: 'PAID' };
check(deskExpenseBodySchema.safeParse({ expense: otherExp, division: null, other: true }).success, 'an expense booked to Other');
check(!deskExpenseBodySchema.safeParse({ expense: otherExp, division: 'SALES', other: true }).success && !deskExpenseBodySchema.safeParse({ expense: exp, division: null, other: true }).success, 'Other has no side and no department');
check(deskExpensesQuerySchema.safeParse({ other: 'true' }).data?.other === true, 'the list can show only Other');
const gq = (o: Record<string, unknown>) => gstInvoicesQuerySchema.safeParse(o);
check(gq({}).success && gq({ status: 'PAID' }).success && gq({ status: 'PARTIAL' }).success && gq({ status: 'UNPAID' }).success && !gq({ status: 'PENDING' }).success, 'GST invoices: Paid, Partial or Unpaid');
check(gq({ departmentId: D, from: '2026-01-01', to: '2026-01-31', search: 'Asha' }).success && !gq({ departmentId: 'Wabastore' }).success, 'GST invoices: department id, dates and client search');
check(!gq({ from: '2026-02-01', to: '2026-01-01' }).success, 'GST invoices: the end date is not before the start');
check(deskExpensesQuerySchema.safeParse({ division: 'UNSET' }).success && !deskExpensesQuerySchema.safeParse({ division: 'sales' }).success, 'the filter takes SALES, SUPPORT or UNSET');


// (20270422000100) Other transactions, supporting documents, the GST register and the Customers ledger
const ot = (o: Record<string, unknown> = {}) =>
  otherTransactionSchema.safeParse({ kind: 'INCOME', title: 'Bank interest', date: today, amount: 1200, category: 'Interest', paymentMethod: 'BANK_TRANSFER', requestId: R, ...o });
check(ot().success && ot({ kind: 'EXPENSE', description: 'December', reference: 'NEFT-1', documentId: D }).success, 'an Other income or expense with every field');
check(!ot({ kind: 'TRANSFER' }).success && !ot({ kind: undefined }).success, 'the type is Income or Expense');
check(path(ot({ title: 'x' })).includes('title') && path(ot({ category: '' })).includes('category') && !ot({ title: 'x'.repeat(121) }).success, 'title (2 to 120) and category are required');
check(!ot({ amount: 0 }).success && !ot({ amount: 1.005 }).success && ot({ amount: '99.50' }).data?.amount === 99.5, 'an amount above zero with at most 2 decimals');
check(!ot({ date: '2999-01-01' }).success && !ot({ paymentMethod: 'BITCOIN' }).success && !ot({ paymentMethod: undefined }).success, 'no future date; the payment mode is one of the listed ones');
check(!ot({ reference: 'x'.repeat(121) }).success && !ot({ description: 'x'.repeat(501) }).success, 'reference at most 120, description at most 500');
check(!ot({ documentId: 'not-an-id' }).success && ot({ documentId: null }).success, 'the document is an uploaded document id, or none');
check(!ot({ requestId: undefined }).success && !ot({ createdBy: D }).success && !ot({ departmentId: D }).success, 'a request id is needed; no person or department can be sent');
const oq = (o: Record<string, unknown>) => otherTransactionsQuerySchema.safeParse(o);
check(oq({}).success && oq({ kind: 'EXPENSE', search: 'rent', from: '2026-01-01', to: '2026-12-31' }).success && !oq({ kind: 'OTHER' }).success && !oq({ from: '2026-02-01', to: '2026-01-01' }).success,
  'the Other list: type, search and a date range that is not backwards');
const fd = (o: Record<string, unknown>) => financeDocumentUploadSchema.safeParse({ fileName: 'bill.pdf', mimeType: 'application/pdf', sizeBytes: 1000, ...o });
check(fd({}).success && fd({ mimeType: 'image/png' }).success && !fd({ mimeType: 'text/html' }).success && !fd({ mimeType: 'image/svg+xml' }).success, 'a document is an image (PNG, JPEG, WebP) or a PDF');
check(!fd({ sizeBytes: 5 * 1024 * 1024 + 1 }).success && !fd({ sizeBytes: 0 }).success && !fd({ path: 'x' }).success, 'at most 5 MB, and no storage path from the browser');
const gr = (o: Record<string, unknown>) => gstRegisterQuerySchema.safeParse(o);
check(gr({}).success && gr({ status: 'PARTIAL', division: 'SUPPORT', departmentId: D, from: '2026-04-01', to: '2027-03-31' }).success, 'the GST register: status, Sales / Support, department, financial year');
check(!gr({ division: 'BOTH' }).success && !gr({ status: 'PENDING' }).success && !gr({ from: '2026-02-01', to: '2026-01-01' }).success && !gr({ pageSize: 101 }).success, 'the GST register refuses unknown values and more than 100 rows a page');
const cl = (o: Record<string, unknown>) => customerLedgerQuerySchema.safeParse(o);
check(cl({}).success && cl({ status: 'NO_INVOICE', division: 'SALES', departmentId: D, search: 'asha', from: '2026-01-01' }).success, 'Customers: search, department, Sales / Support, status, dates');
check(!cl({ status: 'OVERDUE' }).success && !cl({ departmentId: 'Wabastore' }).success && !cl({ from: '2026-02-01', to: '2026-01-01' }).success, 'Customers refuses an unknown status, a department name and a backwards range');

// ---- (20270423000100) the Add / Edit Income form: title, category, an existing customer or a typed payer, a document; Other's party
const C = '00000000-0000-4000-8000-0000000000c1';
const me = (o: Record<string, unknown> = {}) =>
  manualIncomeEditSchema.safeParse({ department: D, division: 'SALES', title: 'Website setup fee', clientName: 'Asha Traders', amount: 2500, category: 'Service fee', date: today, paymentMethod: 'UPI', requestId: R, ...o });
check(me().success, 'the Add Income form: department, side, title, payer, amount, category, date and mode');
check(!me({ title: '' }).success && path(me({ title: 'x' })).includes('title'), 'the income title is required');
check(!me({ category: '' }).success && path(me({ category: undefined })).includes('category'), 'the income category is required');
check(me({ clientName: undefined, customerId: C }).success, 'an existing customer instead of a typed payer');
check(!me({ clientName: undefined, customerId: null }).success && path(me({ clientName: undefined })).includes('clientName'), 'a customer or a payer name is needed');
check(!me({ customerId: 'Asha' }).success, 'a customer is chosen by its id, never typed');
check(me({ documentId: C }).success && !me({ documentId: 'file.pdf' }).success, 'a document is an uploaded file id');
check(!me({ paymentMethod: 'BITCOIN' }).success && !me({ amount: 0 }).success && !me({ date: '2999-01-01' }).success, 'the mode, amount and date rules are the same as before');
check(!me({ department: MANUAL_INCOME_OTHER, division: null }).success && me({ department: MANUAL_INCOME_OTHER, division: null, otherName: 'Consulting' }).success, 'Other needs its name');
check(INCOME_CATEGORIES.length >= 5 && INCOME_CATEGORIES.every(c => c.length >= 2 && c.length <= 80), 'the income categories fit the database limits');
check(mi({ clientName: undefined, customerId: C }).success && !mi({ clientName: undefined }).success, 'the API body (older screens) also takes a customer instead of a payer');
check(mi({ title: 'Setup', category: 'Service fee', documentId: C }).success && !mi({ title: 'x' }).success, 'and the new fields, checked the same way');
const ox = (o: Record<string, unknown> = {}) =>
  otherTransactionSchema.safeParse({ kind: 'EXPENSE', title: 'Printer ink', date: today, amount: 300, category: 'Stationery', paymentMethod: 'CASH', requestId: R, ...o });
check(ox({ party: 'Ink World' }).data?.party === 'Ink World' && ox({ party: '' }).data?.party === null && ox().data?.party === undefined,
  'Other: Paid To / Received From is kept, cleared with an empty value, and left out by older screens');
check(!ox({ party: 'x'.repeat(201) }).success, 'Paid To / Received From is at most 200 characters');

console.log(`ACCOUNTS DESK VALIDATION: ${passed} checks passed`);
