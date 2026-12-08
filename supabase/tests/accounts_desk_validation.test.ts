// The Accounts desk forms (20270323000100) as the form and the API check them before the database checks them again: manual income (a
// department or Other with a name, an amount above zero, a date today or earlier, a source), a GST payment, and the Sales / Support side.
import { deskExpenseBodySchema, deskExpensesQuerySchema, gstInvoicesQuerySchema, gstPaymentSchema, manualIncomeSchema, MANUAL_INCOME_OTHER } from '../../shared/validation.js';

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

console.log(`ACCOUNTS DESK VALIDATION: ${passed} checks passed`);
