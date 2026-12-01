// The Accounts desk forms (20270323000100) as the form and the API check them before the database checks them again: manual income (a
// department or Other with a name, an amount above zero, a date today or earlier, a source), a GST payment, and the Sales / Support side.
import { deskExpenseBodySchema, deskExpensesQuerySchema, gstPaymentSchema, manualIncomeSchema, MANUAL_INCOME_OTHER } from '../../shared/validation.js';

let passed = 0;
const check = (cond: boolean, name: string, extra?: unknown) => {
  if (!cond) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
  console.log('ok -', name);
};
const D = '00000000-0000-4000-8000-000000000001';
const R = '00000000-0000-4000-8000-0000000000aa';
const today = new Date().toISOString().slice(0, 10);
const mi = (o: Record<string, unknown> = {}) => manualIncomeSchema.safeParse({ department: D, date: today, amount: 1000, source: 'Bank transfer', requestId: R, ...o });
const path = (r: { success: boolean; error?: { issues: { path: (string | number)[] }[] } }) => (r.success ? [] : r.error!.issues.map(i => String(i.path[0])));

check(mi().success, 'a department, amount, date and source are enough');
check(mi({ description: '', reference: '' }).success && mi({ description: '' }).data?.description === null, 'empty optional fields become null');
check(!mi({ department: '' }).success && path(mi({ department: '' })).includes('department'), 'the department is mandatory');
check(!mi({ department: 'Wabastore' }).success, 'a department is an id (or Other), never a typed name');
check(mi({ department: MANUAL_INCOME_OTHER, otherName: 'Consulting' }).success, 'Other with a name');
check(!mi({ department: MANUAL_INCOME_OTHER }).success && path(mi({ department: MANUAL_INCOME_OTHER })).includes('otherName'), 'Other needs its name');
check(!mi({ amount: 0 }).success && !mi({ amount: -10 }).success && !mi({ amount: 10.555 }).success, 'zero, negative and three-decimal amounts are refused');
check(mi({ amount: '250.50' }).data?.amount === 250.5, 'an amount typed in a form arrives as text');
check(!mi({ date: '2999-01-01' }).success && !mi({ date: '01/01/2026' }).success, 'a future or badly written date is refused');
check(!mi({ source: '' }).success && !mi({ source: 'x' }).success, 'the source is required');
check(!mi({ requestId: undefined }).success, 'every save carries its request id (a retry saves once)');
check(!mi({ createdBy: D }).success, 'the person is never part of the request');

const gp = (o: Record<string, unknown> = {}) => gstPaymentSchema.safeParse({ amount: 90, paidOn: today, requestId: R, ...o });
check(gp().success && gp({ reference: 'UTR123', note: 'first half' }).success, 'a GST payment: amount, date, optional reference');
check(!gp({ amount: 0 }).success && !gp({ paidOn: '2999-12-31' }).success && !gp({ invoiceId: D }).success, 'zero, a future date or an extra field are refused');

const exp = { date: today, description: 'Ads', category: 'Marketing', amount: 300, status: 'PAID', allocations: [{ departmentId: D, amount: 300 }] };
check(deskExpenseBodySchema.safeParse({ expense: exp, division: 'SALES' }).success && deskExpenseBodySchema.safeParse({ expense: exp, division: null }).success, 'an expense with Sales, Support or no side');
check(!deskExpenseBodySchema.safeParse({ expense: exp, division: 'BOTH' }).success, 'only Sales or Support');
check(!deskExpenseBodySchema.safeParse({ expense: { ...exp, allocations: [{ departmentId: D, amount: 200 }] }, division: 'SALES' }).success, 'the existing expense rules still apply (allocations add up)');
check(deskExpensesQuerySchema.safeParse({ division: 'UNSET' }).success && !deskExpensesQuerySchema.safeParse({ division: 'sales' }).success, 'the filter takes SALES, SUPPORT or UNSET');

console.log(`ACCOUNTS DESK VALIDATION: ${passed} checks passed`);
