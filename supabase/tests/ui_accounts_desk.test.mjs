// Browser test of the authorised accountant's desk (20270323000100, 20270421000100): Add Income Manually (department, Sales / Support, client,
// payment method; Other with its name; what is sent), the department cards' "Manually Add Income", Department Income with Other last, the
// finance e-mail address inside Finance e-mails only, expenses booked to "<department> – Sales / Support" or Other, the GST dashboard (cards,
// status tabs, department / date / client filters, colours, View Invoice), the older GST payment tracker, Customers with View History (summary,
// invoices with paid / outstanding / status, transactions; the empty message; Back keeps the search).
// 20270422000100: the Other card's "+" (Add Income / Add Expense), View Details with Edit and the change history, the document type check;
// Customers as its own ledger (columns, colours, filters, a clickable name, receipts, adjustments, downloads); the GST register (the five cards,
// the columns, Sales / Support, Month, Financial Year and custom range, Excel and PDF of the filtered records); both pages before that
// migration is run (the round-2 lists, said so).
// 20270423000100: the Add Income form's title, income category, existing-customer picker and document; Edit on a manual entry (sent to that
// entry, the list and its history updated); Received From / Paid To on Other.
// Real React components + the app's real stylesheet (npm run build first); the API is an in-page stand-in that follows the real contract.
// Skipped, loudly, when Playwright, Chromium or dist/ are missing.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Accounts desk browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the Accounts desk browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const work = mkdtempSync(path.join(tmpdir(), 'desk-ui-'));
const out = path.join(work, 'bundle.js');
execFileSync('npx', ['esbuild', 'supabase/tests/ui/accounts_desk_harness.tsx', '--bundle', '--format=iife', '--platform=browser', `--outfile=${out}`, '--define:import.meta.env={}', '--jsx=automatic', '--log-level=error'], { stdio: 'inherit' });
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }

const apiScript = () => {
  if (!crypto.randomUUID) crypto.randomUUID = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
  window.__bodies = [];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  const W = '00000000-0000-4000-8000-000000000001', T = '00000000-0000-4000-8000-000000000002';
  const finDepts = [{ departmentId: W, name: 'Wabastore', slug: 'wabastore', income: 5000, incomeCount: 2, expenses: 700, expenseCount: 2, expensesPending: 0, net: 4300 },
                    { departmentId: T, name: 'Wabatalk', slug: 'wabatalk', income: 0, incomeCount: 0, expenses: 0, expenseCount: 0, expensesPending: 0, net: 0 },
                    { departmentId: null, name: 'Other', slug: 'other', isOther: true, income: 0, incomeCount: 0, expenses: 500, expenseCount: 1, expensesPending: 0, net: -500 }];
  window.__gstQueries = [];
  const gstItems = [
    { invoiceId: 'i1', customerId: 'c1', invoiceNumber: 'INV/26-27/001', invoiceDate: '2026-11-01', customerName: 'Asha Rao', businessName: 'Rao Traders', gstin: '27ABCDE1234F1Z5', departmentId: W, department: 'Wabastore', taxable: 1000, cgst: 90, sgst: 90, igst: 0, totalGst: 180, total: 1180, amountPaid: 1180, balance: 0, pending: 0, status: 'PAID', taxTreatment: 'INTRA', paidOn: '2026-11-03', division: 'SALES' },
    { invoiceId: 'i3', customerId: 'c1', invoiceNumber: 'INV/26-27/002', invoiceDate: '2026-11-10', customerName: 'Asha Rao', businessName: 'Rao Traders', gstin: '27ABCDE1234F1Z5', departmentId: W, department: 'Wabastore', taxable: 2000, cgst: 180, sgst: 180, igst: 0, totalGst: 360, total: 2360, amountPaid: 1000, balance: 1360, pending: 0, status: 'PARTIAL', taxTreatment: 'INTRA', paidOn: null, division: 'SUPPORT' },
    { invoiceId: 'i4', customerId: 'c3', invoiceNumber: 'INV/26-27/003', invoiceDate: '2026-11-15', customerName: 'Chetan Iyer', businessName: null, gstin: null, departmentId: T, department: 'Wabatalk', taxable: 500, cgst: 0, sgst: 0, igst: 90, totalGst: 90, total: 590, amountPaid: 0, balance: 590, pending: 0, status: 'UNPAID', taxTreatment: 'INTER', paidOn: null, division: 'SUPPORT' }
  ];
  const manual = [];
  const gstRow = { invoiceId: 'i1', customerId: 'c1', invoiceNumber: 'GST/26-27/001', invoiceDate: '2026-11-01', customerName: 'Asha Rao', businessName: 'Rao Traders', invoiceAmount: 1180, gstAmount: 180, gstPaid: 0, gstRemaining: 180, status: 'PENDING', lastPaidOn: null, lastReference: null, paidByInvoice: false };
  const gstPaid = { ...gstRow, invoiceId: 'i2', invoiceNumber: 'GST/26-27/002', gstPaid: 90, gstRemaining: 0, gstAmount: 90, status: 'PAID', paidByInvoice: true, lastPaidOn: '2026-11-05', lastReference: 'UTR9' };
  const expenses = [
    { id: 'x1', date: '2026-11-02', description: 'Sales ads', category: 'Marketing', amount: 300, part: 300, status: 'PAID', division: 'SALES', departments: [{ departmentId: W, department: 'Wabastore', amount: 300, sides: ['SALES', 'SUPPORT'] }] },
    { id: 'x2', date: '2026-11-03', description: 'Support tools', category: 'Software', amount: 200, part: 200, status: 'PAID', division: 'SUPPORT', departments: [{ departmentId: W, department: 'Wabastore', amount: 200, sides: ['SALES', 'SUPPORT'] }] },
    { id: 'x3', date: '2026-10-03', description: 'Old rent', category: 'Rent', amount: 200, part: 200, status: 'PAID', division: null, departments: [{ departmentId: W, department: 'Wabastore', amount: 200, sides: ['SALES', 'SUPPORT'] }] }
  ];
  const customers = [
    { customerId: 'c1', name: 'Asha Rao', company: 'Rao Traders', phone: '9876543210', email: 'asha@rao.example', customerCode: 'C-1', department: 'Wabastore', stage: 'CUSTOMER', purchaseCount: 2, purchaseTotal: 2360, lastPurchaseAt: '2026-11-01T10:00:00Z' },
    { customerId: 'c2', name: 'Bina Shah', company: null, phone: null, email: 'bina@example.com', customerCode: 'C-2', department: 'Wabastore', stage: 'CUSTOMER', purchaseCount: 0, purchaseTotal: 0, lastPurchaseAt: null }
  ];
  // 20270422000100: the Customers ledger, Other transactions and their history. window.__legacy: the database has not had the migration.
  const update = () => json({ code: 'CONFLICT', message: 'This section needs the latest database update (20270422000100). Ask the administrator to run it.' }, 409);
  window.__ledgerQueries = [];
  const ledger = [
    { customerId: 'c1', name: 'Asha Rao', company: 'Rao Traders', phone: '9876543210', email: 'asha@rao.example', customerCode: 'C-1', departmentId: W, department: 'Wabastore', businessType: 'BOTH', invoiceCount: 2, invoiced: 3540, paid: 2180, outstanding: 1360, status: 'PARTIAL', lastActivityAt: '2026-11-10T00:00:00Z' },
    { customerId: 'c3', name: 'Chetan Iyer', company: null, phone: null, email: null, customerCode: 'C-3', departmentId: T, department: 'Wabatalk', businessType: 'SUPPORT', invoiceCount: 1, invoiced: 590, paid: 0, outstanding: 590, status: 'UNPAID', lastActivityAt: '2026-11-15T00:00:00Z' },
    { customerId: 'c4', name: 'Dev Paid', company: 'Dev Co', phone: null, email: null, customerCode: 'C-4', departmentId: W, department: 'Wabastore', businessType: 'SALES', invoiceCount: 1, invoiced: 1000, paid: 1000, outstanding: 0, status: 'PAID', lastActivityAt: '2026-10-10T00:00:00Z' },
    { customerId: 'c2', name: 'Bina Shah', company: null, phone: null, email: 'bina@example.com', customerCode: 'C-2', departmentId: W, department: 'Wabastore', businessType: null, invoiceCount: 0, invoiced: 0, paid: 0, outstanding: 0, status: 'NO_INVOICE', lastActivityAt: null }
  ];
  const others = [
    { kind: 'INCOME', id: 'o1', title: 'Bank interest', category: 'Interest', amount: 1200, date: '2026-11-06', paymentMethod: 'BANK_TRANSFER', description: null, reference: 'INT-1', document: null, createdBy: 'Accountant', createdAt: '2026-11-06T10:00:00Z', updatedBy: null, updatedAt: null, editCount: 0 },
    { kind: 'EXPENSE', id: 'o2', title: 'Office tea', category: 'Office', amount: 500, date: '2026-11-04', paymentMethod: 'CASH', description: null, reference: null, status: 'PAID', document: { id: 'd1', name: 'tea.pdf', mime: 'application/pdf' }, createdBy: 'Accountant', createdAt: '2026-11-04T10:00:00Z', updatedBy: null, updatedAt: null, editCount: 0 }
  ];
  const otherHistory = { o1: [{ action: 'MANUAL_INCOME_ADDED', at: '2026-11-06T10:00:00Z', by: 'Accountant', before: null, after: null }], o2: [] };
  window.__otherQueries = [];
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const p = u.pathname.replace('/api/v1', '');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    if (method !== 'GET') window.__bodies.push({ method, path: p, body });
    if (p === '/departments') return json(finDepts.map(d => ({ id: d.departmentId, name: d.name, slug: d.slug, description: '' })));
    if (p === '/accounts/finance/departments') return json(finDepts);
    if (p === '/accounts/finance/income') return json({ items: [], total: 0, sum: 0, page: 1, pageSize: 15 });
    if (p === '/accounts/desk/manual-income' && method === 'GET') return json({ items: manual, total: manual.length, sum: manual.reduce((a, m) => a + m.amount, 0), page: 1, pageSize: 10 });
    // the Add / Edit Income form (20270423000100): title, category, an existing customer or a typed payer, a document
    const manualEntry = (id, b, prev = {}) => {
      const other = b.department === 'OTHER';
      const cust = b.customerId ? ledger.find(c => b.customerId.endsWith(c.customerId)) : null;
      return { ...prev, id, departmentId: other ? null : b.department, department: other ? 'Other' : b.department === T ? 'Wabatalk' : 'Wabastore', otherName: other ? b.otherName : null, isOther: other,
        division: b.division ?? null, clientName: cust ? cust.name : b.clientName, customerId: b.customerId ?? null, customerName: cust ? cust.name : null, title: b.title ?? null, category: b.category ?? null,
        paymentMethod: b.paymentMethod, date: b.date, amount: b.amount, source: cust ? cust.name : b.clientName, description: b.description ?? null, reference: b.reference ?? null, document: null,
        status: 'ACTIVE', voidReason: null, createdBy: 'Accountant', createdAt: prev.createdAt || new Date().toISOString(), editCount: prev.editCount ?? 0, replayed: false };
    };
    if (p === '/accounts/desk/manual-income' && method === 'POST') {
      const e = manualEntry(`m${manual.length + 1}`, body);
      manual.unshift(e);
      otherHistory[e.id] = [{ action: 'MANUAL_INCOME_ADDED', at: e.createdAt, by: 'Accountant', before: null, after: null }];
      return json(e, 201);
    }
    {
      const m = /^\/accounts\/desk\/manual-income\/([^/]+)$/.exec(p);
      if (m && method === 'PATCH') {
        const i = manual.findIndex(x => x.id === m[1]);
        const before = manual[i];
        const after = manualEntry(before.id, body, { createdAt: before.createdAt, editCount: before.editCount + 1 });
        after.updatedBy = 'Second Accountant';
        manual[i] = after;
        const pick = x => ({ title: x.title, amount: x.amount, category: x.category, division: x.division, paymentMethod: x.paymentMethod });
        otherHistory[before.id].unshift({ action: 'MANUAL_INCOME_EDITED', at: new Date().toISOString(), by: 'Second Accountant', before: pick(before), after: pick(after) });
        return json(after);
      }
    }
    if (p === '/accounts/desk/department-income') {
      const m = manual.filter(x => !x.isOther).reduce((a, x) => a + x.amount, 0), o = manual.filter(x => x.isOther).reduce((a, x) => a + x.amount, 0);
      const rows = [{ departmentId: W, name: 'Wabastore', isOther: false, verifiedIncome: 5000, verifiedCount: 2, manualIncome: m, manualCount: manual.filter(x => !x.isOther).length, income: 5000 + m, expenses: 700 },
                    { departmentId: T, name: 'Wabatalk', isOther: false, verifiedIncome: 0, verifiedCount: 0, manualIncome: 0, manualCount: 0, income: 0, expenses: 0 },
                    { departmentId: null, name: 'Other', isOther: true, verifiedIncome: 0, verifiedCount: 0, manualIncome: o, manualCount: manual.filter(x => x.isOther).length, income: o, expenses: 0, categories: o ? [{ name: 'Consulting', amount: o, count: 1 }] : [] }];
      return json({ rows, total: 5000 + m + o });
    }
    if (p === '/accounts/finance-mail') return json({ items: [], counts: {} });
    if (p === '/accounts/desk/finance-email') return json({ financeFrom: 'accounts@amuwa.com', financeFromName: 'Amuwa Accounts', invoicesFrom: 'billing@amuwa.com', invoicesFromName: 'Amuwa', replyTo: 'accounts@amuwa.com', live: true });
    if (p === '/accounts/finance/expenses' && method === 'GET') return json({ items: [
      { id: 'x8', date: '2026-11-04', description: 'Office tea', departmentId: null, department: null, allocations: [], allocatedToFilter: null, category: 'Office', amount: 500, status: 'PAID', notes: null, source: 'MANUAL', createdBy: 'Accountant', canChange: true, isOther: true }],
      total: 1, page: 1, pageSize: 15, sum: 500, pending: 0, categories: ['Rent'] });
    if (p === '/accounts/desk/expense-categories') return json({ departments: [
      { departmentId: W, name: 'Wabastore', sides: ['SALES', 'SUPPORT'], sales: 300, salesCount: 1, support: 200, supportCount: 1, unset: 200, unsetCount: 1, total: 700 },
      { departmentId: T, name: 'Wabatalk', sides: ['SUPPORT'], sales: 0, salesCount: 0, support: 0, supportCount: 0, unset: 0, unsetCount: 0, total: 0 }], companyTotal: 1400, companyWide: 200, other: { total: 500, count: 1 } });
    if (p === '/accounts/desk/expenses' && method === 'GET') {
      const d = u.searchParams.get('division');
      if (u.searchParams.get('other') === 'true') return json({ items: [{ id: 'x8', date: '2026-11-04', description: 'Office tea', category: 'Office', amount: 500, part: 500, status: 'PAID', division: null, isOther: true, departments: [] }], total: 1, sum: 500, page: 1, pageSize: 10 });
      const items = expenses.filter(x => !d || (d === 'UNSET' ? x.division === null : x.division === d));
      return json({ items, total: items.length, sum: items.reduce((a, x) => a + x.part, 0), page: 1, pageSize: 10 });
    }
    if (p === '/accounts/desk/expenses' && method === 'POST') return json({ id: 'x9' }, 201);
    if (/^\/accounts\/desk\/expenses\/[^/]+\/side$/.test(p)) { const x = expenses.find(e => p.includes(e.id)); x.division = body.division; return json(null); }
    if (p === '/accounts/desk/gst-invoices' || p === '/accounts/desk/gst-register') {
      const register = p.endsWith('register');
      if (register && window.__legacy) return update();
      const q = Object.fromEntries(u.searchParams);
      window.__gstQueries.push({ ...q, path: p });
      const base = gstItems.filter(r => (!q.departmentId || r.departmentId === q.departmentId) && (!q.from || r.invoiceDate >= q.from) && (!q.to || r.invoiceDate <= q.to)
        && (!q.division || r.division === q.division) && (!q.search || r.customerName.toLowerCase().includes(q.search.toLowerCase())))
        .map(r => { const gstPaid = Math.round(r.totalGst * Math.min(r.amountPaid, r.total) / r.total * 100) / 100; return register ? { ...r, gstPaid, gstOutstanding: r.totalGst - gstPaid } : (({ division, ...x }) => x)(r); });
      const items = base.filter(r => !q.status || r.status === q.status);
      const sum = k => Math.round(base.reduce((a, r) => a + r[k], 0) * 100) / 100;
      return json({ items, total: items.length, counts: { ALL: base.length, PAID: base.filter(r => r.status === 'PAID').length, PARTIAL: base.filter(r => r.status === 'PARTIAL').length, UNPAID: base.filter(r => r.status === 'UNPAID').length },
        summary: { taxable: sum('taxable'), gst: sum('totalGst'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), invoiced: sum('total'), paid: sum('amountPaid'), unpaid: sum('balance'),
          ...(register ? { gstReceived: sum('gstPaid'), gstOutstanding: sum('gstOutstanding'), invoiceCount: base.length } : {}) }, page: Number(q.page || 1), pageSize: Number(q.pageSize || 25) });
    }
    if (p === '/accounts/desk/customer-ledger') {
      if (window.__legacy) return update();
      const q = Object.fromEntries(u.searchParams);
      window.__ledgerQueries.push(q);
      const items = ledger.filter(c => (!q.search || c.name.toLowerCase().includes(q.search.toLowerCase())) && (!q.departmentId || c.departmentId === q.departmentId) && (!q.status || c.status === q.status)
        && (!q.division || c.businessType === 'BOTH' || c.businessType === q.division) && (!q.from || (c.lastActivityAt && c.lastActivityAt.slice(0, 10) >= q.from)));
      // the Add Income customer picker (8 at a time): real customer ids are UUIDs
      if (q.pageSize === '8') return json({ items: items.map(c => ({ ...c, customerId: `00000000-0000-4000-8000-0000000000${c.customerId}` })), total: items.length, summary: {}, page: 1, pageSize: 8 });
      const sum = k => items.reduce((a, c) => a + c[k], 0);
      return json({ items, total: items.length, summary: { customers: items.length, invoiced: sum('invoiced'), paid: sum('paid'), outstanding: sum('outstanding') }, page: 1, pageSize: 20 });
    }
    if (p === '/accounts/desk/other-transactions' && method === 'GET') {
      if (window.__legacy) return update();
      const q = Object.fromEntries(u.searchParams);
      window.__otherQueries.push(q);
      const items = others.filter(x => (!q.kind || x.kind === q.kind) && (!q.search || x.title.toLowerCase().includes(q.search.toLowerCase())));
      const tot = list => { const i = list.filter(x => x.kind === 'INCOME').reduce((a, x) => a + x.amount, 0), e = list.filter(x => x.kind === 'EXPENSE').reduce((a, x) => a + x.amount, 0); return { income: i, expenses: e, net: i - e }; };
      return json({ items, total: items.length, selection: tot(items), totals: { ...tot(others), incomeCount: others.filter(x => x.kind === 'INCOME').length, expenseCount: others.filter(x => x.kind === 'EXPENSE').length }, page: 1, pageSize: 20 });
    }
    if (p === '/accounts/desk/other-transactions' && method === 'POST') {
      const { requestId, documentId, ...rest } = body;
      const x = { ...rest, id: `o${others.length + 1}`, document: null, createdBy: 'Accountant', createdAt: new Date().toISOString(), updatedBy: null, updatedAt: null, editCount: 0, replayed: false };
      others.unshift(x);
      otherHistory[x.id] = [{ action: x.kind === 'INCOME' ? 'MANUAL_INCOME_ADDED' : 'EXPENSE_ADDED', at: x.createdAt, by: 'Accountant', before: null, after: null }];
      return json(x, 201);
    }
    {
      const m = /^\/accounts\/desk\/other-transactions\/(INCOME|EXPENSE)\/([^/]+)(\/history)?$/.exec(p);
      if (m && m[3]) return json(otherHistory[m[2]] || []);
      if (m && method === 'PATCH') {
        const x = others.find(o => o.id === m[2]);
        const pick = o => ({ title: o.title, category: o.category, amount: o.amount, date: o.date, paymentMethod: o.paymentMethod, description: o.description ?? null, reference: o.reference ?? null });
        const before = pick(x);
        Object.assign(x, { title: body.title, category: body.category, amount: body.amount, date: body.date, paymentMethod: body.paymentMethod, description: body.description ?? null, reference: body.reference ?? null,
          editCount: x.editCount + 1, updatedBy: 'Accountant', updatedAt: new Date().toISOString() });
        otherHistory[x.id].unshift({ action: x.kind === 'INCOME' ? 'OTHER_INCOME_EDITED' : 'OTHER_EXPENSE_EDITED', at: x.updatedAt, by: 'Accountant', before, after: pick(x) });
        return json(x);
      }
    }
    if (/^\/accounts\/desk\/finance-documents\/[^/]+\/url$/.test(p)) { window.__docUrl = p; return json({ url: 'about:blank', expiresInSeconds: 120, fileName: 'tea.pdf' }); }
    if (/^\/pipeline\/payment-proofs\/[^/]+\/url$/.test(p)) { window.__receipt = p + u.search; return json({ url: '#receipt', expiresInSeconds: 120, fileName: 'proof.png' }); }
    if (/^\/invoices\/[^/]+\/pdf$/.test(p)) { window.__pdf = (window.__pdf || []).concat(p + u.search); return json({ code: 'NOT_FOUND', message: 'The PDF is not ready.' }, 404); }
    if (p === '/accounts/desk/gst') {
      const s = u.searchParams.get('status');
      const items = [gstRow, gstPaid].filter(r => !s || r.status === s);
      return json({ items, total: items.length, counts: { PAID: 1, PARTIAL: gstRow.status === 'PARTIAL' ? 1 : 0, PENDING: gstRow.status === 'PENDING' ? 1 : 0 }, gstTotal: 270, gstPaid: 90 + gstRow.gstPaid, gstRemaining: gstRow.gstRemaining, page: 1, pageSize: 15 });
    }
    if (p === '/accounts/desk/gst/i1/payments') {
      gstRow.gstPaid += body.amount; gstRow.gstRemaining = 180 - gstRow.gstPaid; gstRow.status = gstRow.gstRemaining <= 0 ? 'PAID' : 'PARTIAL'; gstRow.lastReference = body.reference;
      return json({ id: 'g1', replayed: false }, 201);
    }
    if (p === '/accounts/desk/customers') {
      const q = (u.searchParams.get('search') || '').toLowerCase();
      const items = customers.filter(c => !q || c.name.toLowerCase().includes(q));
      return json({ items, total: items.length, page: 1, pageSize: 20 });
    }
    if (p === '/accounts/desk/customers/c1/history') return json({
      customer: { customerId: 'c1', name: 'Asha Rao', company: 'Rao Traders', phone: '9876543210', email: 'asha@rao.example', customerCode: 'C-1', customerSince: '2026-01-01', stage: 'CUSTOMER' },
      orders: [{ orderKey: 'SALE:c1', type: 'INITIAL_SALE', date: '2026-11-01T10:00:00Z', billed: 1180, department: 'Wabastore', collected: 1180, pending: 0, paymentStatus: 'PAID', services: 'WhatsApp API' }],
      invoices: [{ invoiceId: 'i1', invoiceNumber: 'GST/26-27/001', invoiceDate: '2026-11-01', amount: 1180, taxable: 1000, gst: 180, cgst: 90, sgst: 90, igst: 0, department: 'Wabastore', amountPaid: 500, outstanding: 680, cancelled: false, paymentStatus: 'PARTIAL', paidOn: null, gstStatus: 'PARTIAL', gstRemaining: 90,
        division: 'SALES', gstin: '27ABCDE1234F1Z5', taxTreatment: 'INTRA_STATE', items: [{ name: 'WhatsApp API', particulars: 'WhatsApp API setup', serviceCode: 'WHATSAPP_API', amount: 1180, gst: 180 }] }],
      transactions: [{ key: 'CP:1', date: '2026-11-02T10:00:00Z', type: 'INITIAL_SALE', amount: 500, status: 'COLLECTED', method: 'UPI', reference: 'UTR-77', service: 'WhatsApp API', department: 'Wabastore' },
                     { key: 'CP:2', date: '2026-11-05T10:00:00Z', type: 'INITIAL_SALE', amount: 680, status: 'PENDING', method: 'BANK_TRANSFER', reference: null, service: 'WhatsApp API', department: 'Wabastore' }],
      summary: { purchases: 1, billed: 1180, paid: 500, outstanding: 680, invoiced: 1180, invoiceCount: 1 },
      receipts: [{ id: 'r1', name: 'upi-screenshot.png', mime: 'image/png', uploadedAt: '2026-11-02T10:00:00Z', source: 'ACCOUNTS', paymentId: null }],
      adjustments: [{ kind: 'PAYMENT_REJECTED', date: '2026-11-03T10:00:00Z', amount: 100, reference: 'UTR-BAD', method: 'UPI', note: 'WhatsApp API' }],
      discountsRecorded: false,
      services: [{ serviceCode: 'WHATSAPP_API', name: 'WhatsApp API', plan: 'Gold', price: 1000, billingCycle: 'MONTHLY', status: 'LIVE', startedOn: '2026-11-02', renewsOn: '2026-12-02', current: true },
                 { serviceCode: 'AI_CHATBOT', name: 'AI Chatbot', plan: null, price: null, billingCycle: null, status: 'EXPIRED', startedOn: '2025-01-01', renewsOn: null, current: false }],
      hasHistory: true });
    if (p === '/accounts/desk/customers/c2/history') return json({ customer: { customerId: 'c2', name: 'Bina Shah', company: null, phone: null, email: 'bina@example.com', customerCode: 'C-2', customerSince: null, stage: 'CUSTOMER' }, orders: [], invoices: [], services: [], hasHistory: false });
    return json({ code: 'NOT_FOUND', message: 'no' }, 404);
  };
};

const open = async (mount, waitFor, vp = { width: 1280, height: 900 }, legacy = false) => {
  const page = await browser.newPage({ viewport: vp, acceptDownloads: true });
  page.on('pageerror', e => console.log('pageerror:', e.message.slice(0, 300)));
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div>`);
  await page.evaluate(apiScript);
  if (legacy) await page.evaluate(() => { window.__legacy = true; });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(m => window[m](), mount);
  await page.waitForSelector(waitFor, { timeout: 5000 });
  return page;
};
const bodies = page => page.evaluate(() => window.__bodies);
const window_last = a => a[a.length - 1] || {};

try {
  // ---- Income: Add Income Manually ------------------------------------------------------------------------------------------------------
  {
    const plain = await open('mountIncomePlain', 'text=Income');
    await plain.waitForTimeout(300);
    check((await plain.locator('[data-testid="add-income-manually"]').count()) === 0, 'the ordinary Income page (other accountants) has no manual income');
    await plain.close();

    const page = await open('mountIncome', '[data-testid="add-income-manually"]');
    await page.waitForSelector('text=No income has been entered manually yet.');
    check(true, 'the Accounts staff member sees Add Income and an empty manual list');
    await page.click('[data-testid="add-income-manually"]');
    await page.waitForSelector('[data-testid="manual-income-form"]');
    const save = () => page.click('[data-testid="manual-income-form"] button[type="submit"]');
    check((await page.textContent('[data-testid="manual-income-form"] button[type="submit"]')).trim() === 'Save' && (await page.locator('[data-testid="manual-income-form"] button:has-text("Cancel")').count()) === 1,
      'the form has Save and Cancel');
    await page.fill('#mi-amount', '1500');
    await page.fill('#mi-client', 'Rao Traders');
    await save();
    await page.waitForSelector('text=Choose the department.');
    const missing = await page.textContent('[data-testid="manual-income-form"]');
    check(missing.includes('Enter the income title.') && missing.includes('Choose the income category.'), 'the income title and category are required', missing);
    check((await bodies(page)).length === 0, 'without a department nothing is sent and the field says so');
    const options = await page.locator('#mi-dept option').allTextContents();
    check(options[options.length - 1] === 'Other' && options.includes('Wabastore'), 'the department list ends with Other', options);
    await page.selectOption('#mi-dept', 'OTHER');
    await page.fill('#mi-title', 'Consulting fee');
    const cats = await page.locator('#mi-category option').allTextContents();
    check(cats.includes('Service fee') && cats.includes('Interest') && cats.includes('Miscellaneous'), 'the income category is a list', cats);
    await page.selectOption('#mi-category', 'Consulting');
    await save();
    await page.waitForSelector('text=Type the Other income category name.');
    await page.fill('#mi-other', 'Consulting');
    await page.fill('#mi-amount', '-5');
    await save();
    await page.waitForSelector('text=Please fix the highlighted fields.');
    check((await bodies(page)).length === 0, 'a negative amount is refused before sending');
    await page.fill('#mi-amount', '750.50');
    await page.fill('#mi-ref', 'UTR-55');
    await save();
    await page.waitForSelector('text=Choose the payment mode.');
    check((await bodies(page)).length === 0, 'the payment method is required');
    check((await page.locator('#mi-side').count()) === 0, 'Other has no Sales or Support choice');
    await page.selectOption('#mi-method', 'BANK_TRANSFER');
    await save();
    await page.waitForSelector('[data-testid="manual-income-row"]');
    const sent = (await bodies(page)).find(b => b.path === '/accounts/desk/manual-income');
    check(sent && sent.body.department === 'OTHER' && sent.body.otherName === 'Consulting' && sent.body.amount === 750.5 && sent.body.reference === 'UTR-55' && sent.body.clientName === 'Rao Traders'
      && sent.body.paymentMethod === 'BANK_TRANSFER' && !sent.body.division && /^[0-9a-f-]{36}$/.test(sent.body.requestId) && sent.body.title === 'Consulting fee' && sent.body.category === 'Consulting'
      && sent.body.customerId === null && sent.body.documentId === null,
      'Other income is sent with its name, title, category, payer, mode, amount, reference and a request id', sent);
    await page.waitForSelector('text=added to Other');
    check(true, 'a confirmation names the amount and where it was added');
    check((await page.textContent('[data-testid="manual-income-sum"]')).includes('750.50'), 'and appears in the manual income list with its total');
    check((await page.textContent('[data-testid="manual-income-row"]')).includes('Consulting fee'), 'the list shows the income title');

    // Edit: the saved values, sent to that entry, the list and the history follow
    await page.click('[data-testid="manual-income-edit"]');
    await page.waitForSelector('[data-testid="manual-income-form"]');
    check((await page.inputValue('#mi-title')) === 'Consulting fee' && (await page.inputValue('#mi-amount')) === '750.5' && (await page.inputValue('#mi-category')) === 'Consulting'
      && (await page.inputValue('#mi-dept')) === 'OTHER' && (await page.inputValue('#mi-client')) === 'Rao Traders', 'Edit opens the saved values');
    await page.fill('#mi-amount', '800');
    await save();
    await page.waitForSelector('[data-testid="manual-income-form"]', { state: 'detached' });
    const edit = window_last(await bodies(page));
    check(edit.method === 'PATCH' && edit.path === '/accounts/desk/manual-income/m1' && edit.body.amount === 800 && edit.body.title === 'Consulting fee', 'the edit is sent to that entry', edit);
    await page.waitForFunction(() => document.querySelector('[data-testid="manual-income-sum"]')?.textContent?.includes('800'));
    check((await page.textContent('[data-testid="manual-income-row"]')).includes('Edited 1 time'), 'the row says it was edited and by whom');
    await page.click('[data-testid="manual-income-history-toggle"]');
    await page.waitForSelector('[data-testid="manual-income-history"]');
    const hist = await page.textContent('[data-testid="manual-income-history"]');
    check(hist.includes('Edited') && hist.includes('Second Accountant') && hist.includes('750.50') && hist.includes('800') && hist.includes('Added'), 'the history: who, and the amount before and after', hist);

    // an existing CRM customer instead of a typed payer
    await page.click('[data-testid="add-income-manually"]');
    await page.waitForSelector('[data-testid="manual-income-form"]');
    await page.fill('[data-testid="mi-customer-search"]', 'Asha');
    await page.waitForSelector('[data-testid="mi-customer-option"]');
    await page.click('[data-testid="mi-customer-option"]');
    await page.waitForSelector('[data-testid="mi-customer-chosen"]');
    check((await page.locator('#mi-client').count()) === 0, 'once a customer is chosen, no payer name is asked');
    await page.selectOption('#mi-dept', '00000000-0000-4000-8000-000000000002');
    await page.fill('#mi-title', 'Annual support');
    await page.selectOption('#mi-category', 'Subscription');
    await page.fill('#mi-amount', '2000');
    await page.selectOption('#mi-method', 'UPI');
    await save();
    await page.waitForSelector('[data-testid="manual-income-form"]', { state: 'detached' });
    const withCustomer = window_last(await bodies(page));
    check(withCustomer.body.customerId === '00000000-0000-4000-8000-0000000000c1' && withCustomer.body.clientName === undefined && withCustomer.body.division === 'SUPPORT', 'the chosen customer is sent by its id (no customer is created)', withCustomer);
    await page.close();
  }

  // ---- Department Income: Other last, totals --------------------------------------------------------------------------------------------
  {
    const page = await open('mountDeptIncome', '[data-testid="desk-department-income"] table');
    const names = await page.locator('[data-testid="desk-department-income"] tbody th').allTextContents();
    check(names[names.length - 1].startsWith('Other'), 'Other is the last row of the department-wise income', names);
    await page.click('button[aria-label="Add income manually to Wabastore"]');
    await page.waitForSelector('[data-testid="manual-income-form"]');
    // the department list is read from the server after the form opens: until it arrives the select has no matching option and reads empty
    await page.waitForFunction(() => document.querySelector('#mi-dept')?.value === '00000000-0000-4000-8000-000000000001', null, { timeout: 10000 }).catch(() => {});
    check((await page.inputValue('#mi-dept')) === '00000000-0000-4000-8000-000000000001', 'adding from a department row pre-selects that department');
    await page.fill('#mi-amount', '1000');
    await page.fill('#mi-client', 'Bina Shah');
    await page.fill('#mi-title', 'Setup fee');
    await page.selectOption('#mi-category', 'Service fee');
    await page.selectOption('#mi-method', 'CASH');
    await page.click('[data-testid="manual-income-form"] button[type="submit"]');
    await page.waitForSelector('text=Choose Sales or Support.');
    check(!(await bodies(page)).some(b => b.path === '/accounts/desk/manual-income'), 'a department with Sales and Support needs the side');
    await page.selectOption('#mi-side', 'SUPPORT');
    await page.click('[data-testid="manual-income-form"] button[type="submit"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="desk-income-total"]')?.textContent?.includes('6,000'));
    const sentDept = (await bodies(page)).find(b => b.path === '/accounts/desk/manual-income');
    check(sentDept.body.division === 'SUPPORT' && sentDept.body.department === '00000000-0000-4000-8000-000000000001', 'the side is sent with the department', sentDept);
    check(true, 'the department total updates at once after saving');
    await page.close();
  }

  // ---- Department cards: + Add Income on each card, Other without the business detail -------------------------------------------------
  {
    const page = await open('mountDeptCards', '[data-testid="department-box-other"]');
    check((await page.locator('[data-testid="dept-add-income"]').count()) === 2 && (await page.locator('[data-testid="department-box-other"] [data-testid="other-add"]').count()) === 1
      && (await page.locator('[data-testid="department-box-other"] [data-testid="other-view-details"]').count()) === 1,
      'every department card has + Add Income; Other has its "+" and View Details');
    check((await page.locator('[data-testid="department-box"]').first().textContent()).includes('View Details') && (await page.locator('[data-testid="dept-add-income"]').first().textContent()).trim() === 'Add Income',
      'the cards say View Details and + Add Income');
    check((await page.textContent('[data-testid="department-box-other"]')).includes('500'), 'the Other card shows its expenses');
    check((await page.locator('[data-testid="department-box-other"] button[aria-label^="Open"]').count()) === 0, 'Other opens no Sales / Support business detail');
    await page.click('button[aria-label="Add income to Wabatalk"]');
    await page.waitForSelector('[data-testid="manual-income-form"]');
    await page.waitForFunction(() => document.querySelector('#mi-side')?.value === 'SUPPORT');
    check((await page.inputValue('#mi-dept')) === '00000000-0000-4000-8000-000000000002', 'the card pre-selects its department, and a one-side department its side');
    await page.close();
    const plain = await open('mountDeptCardsPlain', '[data-testid="department-box"]');
    await plain.waitForTimeout(300);
    check((await plain.locator('[data-testid="dept-add-income"]').count()) === 0, 'without the desk (the Accounts head, other departments) the cards have no Add Income');
    await plain.close();
  }

  // ---- Other: "+" Add Income / Add Expense, View Details, Edit, change history (20270422000100) ---------------------------------------------
  {
    const page = await open('mountDeptCards', '[data-testid="department-box-other"]');
    await page.click('[data-testid="other-add"]');
    check((await page.locator('[role="menuitem"]').allTextContents()).join('|') === 'Add Income|Add Expense', 'the "+" offers Add Income and Add Expense');
    await page.click('[data-testid="other-add-expense"]');
    await page.waitForSelector('[data-testid="other-form"]');
    check((await page.inputValue('#ot-kind')) === 'EXPENSE', 'Add Expense opens the form as an expense');
    await page.click('[data-testid="other-form"] button[type="submit"]');
    await page.waitForSelector('text=Please fix the highlighted fields.');
    const errs = await page.textContent('[data-testid="other-form"]');
    check(errs.includes('Enter the transaction title.') && errs.includes('Enter the category.') && errs.includes('Choose the payment mode.') && !(await bodies(page)).length,
      'an empty form names each missing field and sends nothing', errs);
    await page.setInputFiles('[data-testid="other-doc-file"]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await page.waitForSelector('text=The document must be an image (PNG, JPEG or WebP) or a PDF.');
    check(!(await bodies(page)).some(b => b.path.includes('finance-documents')), 'a document of the wrong type is refused before any upload');
    await page.fill('#ot-title', 'Office rent December');
    await page.fill('#ot-amount', '15000');
    await page.fill('#ot-category', 'Rent');
    await page.selectOption('#ot-method', 'BANK_TRANSFER');
    await page.fill('#ot-ref', 'NEFT-12');
    check((await page.textContent('label[for="ot-party"]')).includes('Paid to'), 'an expense asks who was paid');
    await page.fill('#ot-party', 'Sharma Estates');
    await page.click('[data-testid="other-form"] button[type="submit"]');
    await page.waitForSelector('[data-testid="other-form"]', { state: 'detached' });
    const add = window_last(await bodies(page));
    check(add.method === 'POST' && add.path === '/accounts/desk/other-transactions' && add.body.kind === 'EXPENSE' && add.body.title === 'Office rent December' && add.body.amount === 15000
      && add.body.category === 'Rent' && add.body.paymentMethod === 'BANK_TRANSFER' && add.body.reference === 'NEFT-12' && /^[0-9a-f-]{36}$/.test(add.body.requestId) && add.body.documentId === null
      && add.body.party === 'Sharma Estates',
      'the expense is sent with every field and one request id', add);
    await page.click('[data-testid="other-view-details"]');
    await page.waitForSelector('[data-testid="other-row"]');
    check((await page.locator('[data-testid="other-row"]').count()) === 3, 'View Details lists every Other transaction (the new one included)');
    check((await page.locator('[data-testid="other-row"]').first().textContent()).includes('Paid to Sharma Estates'), 'and shows who was paid');
    const totals = await page.textContent('[data-testid="other-totals"]');
    check(totals.includes('1,200') && totals.includes('15,500') && totals.includes('14,300'), 'the totals: income, expenses and net', totals);
    await page.selectOption('[data-testid="other-kind-filter"]', 'INCOME');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="other-row"]').length === 1);
    check(window_last(await page.evaluate(() => window.__otherQueries)).kind === 'INCOME', 'the type filter is sent to the server');
    await page.click('[data-testid="other-edit"]');
    await page.waitForSelector('[data-testid="other-form"]');
    check((await page.inputValue('#ot-title')) === 'Bank interest' && (await page.inputValue('#ot-amount')) === '1200' && (await page.isDisabled('#ot-kind')), 'Edit opens the saved values; the type cannot change');
    check((await page.textContent('label[for="ot-party"]')).includes('Received from'), 'income asks who paid it');
    await page.fill('#ot-amount', '1250');
    await page.click('[data-testid="other-form"] button[type="submit"]');
    await page.waitForSelector('[data-testid="other-details"]');
    const edit = window_last(await bodies(page));
    check(edit.method === 'PATCH' && edit.path === '/accounts/desk/other-transactions/INCOME/o1' && edit.body.amount === 1250 && edit.body.title === 'Bank interest', 'the edit is sent to that transaction', edit);
    await page.waitForSelector('[data-testid="other-row"]');
    check((await page.textContent('[data-testid="other-row"]')).includes('edited 1 time'), 'the row says it was edited, by whom and when');
    await page.click('[data-testid="other-history-toggle"]');
    await page.waitForSelector('[data-testid="other-history"]');
    const hist = await page.textContent('[data-testid="other-history"]');
    check(hist.includes('Edited') && hist.includes('Amount') && hist.includes('1,200') && hist.includes('1,250') && hist.includes('Added'), 'the history shows the change with before and after', hist);
    await page.close();
  }

  // ---- Finance e-mail address -----------------------------------------------------------------------------------------------------------
  {
    const page = await open('mountMails', '[data-testid="finance-email-address"]');
    check((await page.textContent('[data-testid="finance-email-address"]')) === 'accounts@amuwa.com', 'the finance e-mail address is shown in the Finance e-mails section');
    check((await page.textContent('[data-testid="finance-email-card"]')).includes('billing@amuwa.com'), 'with the invoices sender when it differs');
    // 20270428000100: expenses no longer e-mail the Department Head, so neither screen says they do
    check(!/expense/i.test(await page.textContent('[data-testid="finance-email-card"]')) && !/expense is allocated/i.test(await page.textContent('body')),
      'the Finance e-mails page and the address card mention payment e-mails only');
    await page.close();
    const plain = await open('mountMailsPlain', 'text=Finance e-mails');
    await plain.waitForTimeout(300);
    check((await plain.locator('[data-testid="finance-email-card"]').count()) === 0, 'other accountants do not see the address');
    await plain.close();
  }

  // ---- Expenses: Sales and Support ------------------------------------------------------------------------------------------------------
  {
    const page = await open('mountExpenses', '[data-testid="desk-expense-filter"]');
    await page.waitForSelector('[data-testid="desk-expense-row"]');
    const opts = await page.locator('[data-testid="desk-expense-filter"] option').allTextContents();
    check(opts.includes('Wabastore – Sales') && opts.includes('Wabastore – Support') && opts.includes('Wabatalk – Support') && !opts.includes('Wabatalk – Sales') && opts.includes('Other'), 'the filter has "Department – Sales / Support" (Wabatalk only Support) and Other', opts);
    check((await page.textContent('[data-testid="desk-expense-other-row"]')).includes('500'), 'Other has its own expense total');
    await page.waitForSelector('text=Office tea');
    check((await page.locator('td:has-text("Other"), span:text-is("Other")').count()) > 0, 'the expense list labels the Other expense "Other", not company-wide');
    await page.selectOption('[data-testid="desk-expense-filter"]', { label: 'Other' });
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="desk-expense-row"]')].every(r => r.textContent.includes('Office tea')));
    check((await page.textContent('[data-testid="desk-expense-row"]')).includes('Other') && (await page.textContent('[data-testid="desk-expense-sum"]')).includes('500'), 'the Other filter lists only Other with its total');
    await page.selectOption('[data-testid="desk-expense-filter"]', { label: 'Wabastore – Sales' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="desk-expense-row"]').length === 1);
    check((await page.textContent('[data-testid="desk-expense-row"]')).includes('Sales ads') && (await page.textContent('[data-testid="desk-expense-sum"]')).includes('300'), 'Wabastore (Sales) shows only the Sales expense and its total');
    await page.selectOption('[data-testid="desk-expense-filter"]', { label: 'Wabastore – Support' });
    await page.waitForFunction(() => document.querySelector('[data-testid="desk-expense-row"]')?.textContent?.includes('Support tools'));
    check((await page.locator('[data-testid="desk-expense-row"]').count()) === 1 && (await page.textContent('[data-testid="desk-expense-sum"]')).includes('200'), 'Wabastore (Support) shows a different expense and total');
    await page.selectOption('[data-testid="desk-expense-filter"]', { label: 'Wabastore – side not set' });
    await page.waitForFunction(() => document.querySelector('[data-testid="desk-expense-row"]')?.textContent?.includes('Old rent'));
    await page.selectOption('select[aria-label="Side of Old rent"]', 'SALES');
    await page.waitForFunction(() => window.__bodies.some(b => b.path === '/accounts/desk/expenses/x3/side' && b.body.division === 'SALES'));
    check(true, 'an older expense gets its side from the list');
    // a new expense with its side, in one request
    await page.click('button:has-text("Add expense")');
    await page.fill('#exp-amount', '400');
    await page.fill('#exp-desc', 'Sales event');
    await page.fill('#exp-cat', 'Marketing');
    check((await page.locator('[data-testid="expense-side"]').count()) === 0, 'the side is asked only once a department is chosen');
    await page.click('button:has-text("Allocate to departments")');
    await page.selectOption('select[aria-label="Department for row 1"]', '00000000-0000-4000-8000-000000000001');
    await page.selectOption('[data-testid="expense-side"]', 'SALES');
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => window.__bodies.some(b => b.path === '/accounts/desk/expenses' && b.method === 'POST'));
    const add = (await bodies(page)).find(b => b.path === '/accounts/desk/expenses' && b.method === 'POST');
    check(add.body.division === 'SALES' && add.body.expense.amount === 400 && add.body.expense.allocations[0].amount === 400, 'a new expense is saved with its Sales side in one request', add);
    check(!(await bodies(page)).some(b => b.path === '/accounts/finance/expenses'), 'and not through the ordinary expense route');
    // "Booked to": one department's side, or Other
    await page.waitForSelector('[data-testid="expense-target"]', { state: 'detached' });
    await page.click('button:has-text("Add expense")');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="expense-target"] option').length > 2);
    const targets = await page.locator('[data-testid="expense-target"] option').allTextContents();
    check(targets.includes('Wabastore – Sales') && targets.includes('Wabastore – Support') && targets.includes('Wabatalk – Support') && !targets.includes('Wabatalk – Sales') && targets[targets.length - 1] === 'Other',
      'Booked to offers each department\'s sides, built from the departments, and Other', targets);
    await page.fill('#exp-amount', '250');
    await page.fill('#exp-desc', 'Support headsets');
    await page.fill('#exp-cat', 'Equipment');
    await page.selectOption('[data-testid="expense-target"]', { label: 'Wabatalk – Support' });
    check((await page.locator('[data-testid="expense-allocations"]').count()) === 0, 'a chosen side needs no department rows');
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => window.__bodies.filter(b => b.path === '/accounts/desk/expenses' && b.method === 'POST').length === 2);
    const add2 = (await bodies(page)).filter(b => b.path === '/accounts/desk/expenses' && b.method === 'POST')[1];
    check(add2.body.division === 'SUPPORT' && add2.body.expense.allocations.length === 1 && add2.body.expense.allocations[0].departmentId === '00000000-0000-4000-8000-000000000002' && add2.body.expense.allocations[0].amount === 250 && !add2.body.other,
      '"Wabatalk – Support" saves the whole amount to Wabatalk, Support side', add2);
    await page.waitForSelector('[data-testid="expense-target"]', { state: 'detached' });
    await page.click('button:has-text("Add expense")');
    await page.fill('#exp-amount', '120');
    await page.fill('#exp-desc', 'Bank charges');
    await page.fill('#exp-cat', 'Bank');
    await page.selectOption('[data-testid="expense-target"]', 'OTHER');
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => window.__bodies.filter(b => b.path === '/accounts/desk/expenses' && b.method === 'POST').length === 3);
    const add3 = (await bodies(page)).filter(b => b.path === '/accounts/desk/expenses' && b.method === 'POST')[2];
    check(add3.body.other === true && add3.body.division === null && add3.body.expense.allocations.length === 0, 'Other is saved with no department and no side', add3);
    await page.close();
  }

  // ---- GST register -------------------------------------------------------------------------------------------------------------------
  {
    const page = await open('mountGst', '[data-testid="gst-row"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-card"]')[4]?.textContent.includes('3'));
    const cards = await page.locator('[data-testid="gst-card"]').allTextContents();
    check(cards.length === 5 && cards[0].includes('Total taxable') && cards[0].includes('3,500') && cards[1].includes('630') && cards[2].includes('GST received') && cards[2].includes('332.54')
      && cards[3].includes('Outstanding customer GST') && cards[3].includes('297.46') && cards[4].startsWith('Total GST invoices3₹'),
      'the five cards: taxable, GST, GST received, outstanding GST, GST invoices (from the invoices, not hard-coded)', cards);
    check(window_last(await page.evaluate(() => window.__gstQueries)).path === '/accounts/desk/gst-register', 'the page reads the GST register');
    const head = await page.locator('table[aria-label="GST invoices"] thead th').allTextContents();
    check(['Customer', 'Company', 'Department', 'GSTIN', 'Invoice No', 'Invoice date', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total GST', 'Invoice amount', 'Amount paid', 'Outstanding', 'Payment status', 'Invoice'].every(h => head.includes(h)), 'every column asked for', head);
    const tones = await page.$$eval('[data-testid="gst-status"] span:first-child', els => els.map(e => `${e.textContent}:${e.className}`));
    check(tones.some(t => t.startsWith('Paid:') && t.includes('emerald')) && tones.some(t => t.startsWith('Partially Paid:') && t.includes('orange')) && tones.some(t => t.startsWith('Unpaid:') && t.includes('rose')),
      'Paid green, Partially Paid orange, Unpaid red', tones);
    const partial = await page.locator('[data-testid="gst-row"]', { hasText: 'INV/26-27/002' }).textContent();
    check(partial.includes('Rao Traders') && partial.includes('1,000') && partial.includes('1,360'), 'a row shows the company, amount paid and outstanding', partial);
    check((await page.textContent('[data-testid="gst-tab-PARTIAL"]')).includes('1') && (await page.textContent('[data-testid="gst-tab-ALL"]')).includes('3'), 'each tab shows its count');
    await page.click('[data-testid="gst-tab-UNPAID"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 1);
    check((await page.textContent('[data-testid="gst-row"]')).includes('INV/26-27/003') && (await page.locator('[data-testid="gst-card"]').first().textContent()).includes('3,500'), 'Unpaid lists only the unpaid invoice; the cards keep every status');
    await page.click('[data-testid="gst-tab-ALL"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 3);
    await page.selectOption('[data-testid="gst-division"]', 'SALES');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 1);
    check(window_last(await page.evaluate(() => window.__gstQueries)).division === 'SALES' && (await page.textContent('[data-testid="gst-row"]')).includes('INV/26-27/001'), 'the Sales / Support filter');
    await page.selectOption('[data-testid="gst-division"]', '');
    await page.selectOption('select[aria-label="Filter by department"]', { label: 'Wabastore' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 2);
    check(window_last(await page.evaluate(() => window.__gstQueries)).departmentId === '00000000-0000-4000-8000-000000000001', 'the department filter sends the department id');
    await page.selectOption('[data-testid="gst-period"]', 'MONTH');
    await page.fill('[data-testid="gst-month"]', '2026-10');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 0);
    let q = window_last(await page.evaluate(() => window.__gstQueries));
    check(q.from === '2026-10-01' && q.to === '2026-10-31', 'Month sends that month\'s first and last day', q);
    await page.selectOption('[data-testid="gst-period"]', 'FY');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 2);
    await page.selectOption('[data-testid="gst-fy"]', '2026');
    q = window_last(await page.evaluate(() => window.__gstQueries));
    check(q.from === '2026-04-01' && q.to === '2027-03-31', 'Financial Year sends 1 April to 31 March', q);
    await page.selectOption('[data-testid="gst-period"]', 'CUSTOM');
    await page.fill('input[aria-label="Invoice date from"]', '2026-11-05');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 1);
    check(window_last(await page.evaluate(() => window.__gstQueries)).from === '2026-11-05', 'the custom date range is sent');
    // Excel and PDF hold the filtered records: every page read again with these filters
    const before = (await page.evaluate(() => window.__gstQueries)).length;
    const [xlsx] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid="gst-export-xlsx"]')]);
    const xq = (await page.evaluate(() => window.__gstQueries)).slice(before);
    check(xlsx.suggestedFilename() === 'gst-register-2026-11-05.xlsx' && xq.length >= 1 && xq.every(x => x.pageSize === '100' && x.from === '2026-11-05' && x.departmentId === '00000000-0000-4000-8000-000000000001'),
      'Excel: the filtered records (department and dates), read 100 at a time', { name: xlsx.suggestedFilename(), xq });
    const xbytes = readFileSync(await xlsx.path());
    check(xbytes[0] === 0x50 && xbytes[1] === 0x4b, 'the Excel file is a real .xlsx (a zip)');
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid="gst-export-pdf"]')]);
    const pbytes = readFileSync(await pdf.path());
    check(pdf.suggestedFilename().endsWith('.pdf') && pbytes.subarray(0, 5).toString() === '%PDF-', 'PDF: a real PDF of the same records', pdf.suggestedFilename());
    await page.click('button:has-text("Clear filters")');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 3);
    await page.fill('input[aria-label^="Search by client"]', 'chetan');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 1 && document.querySelector('[data-testid="gst-row"]').textContent.includes('Chetan'));
    check((await page.textContent('[data-testid="gst-row"]')).includes('Not given'), 'the customer search, and an invoice without GSTIN says so');
    await page.fill('input[aria-label^="Search by client"]', 'nobody');
    await page.waitForSelector('text=No invoice matches these filters');
    check(true, 'no match shows the empty message');
    await page.fill('input[aria-label^="Search by client"]', '');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 3);
    await page.click('button[aria-label="View invoice INV/26-27/003"]');
    await page.waitForFunction(() => (window.__pdf || []).length > 0);
    check((await page.evaluate(() => window.__pdf))[0].includes('/invoices/i4/pdf'), 'View Invoice opens that invoice', await page.evaluate(() => window.__pdf));
    await page.waitForSelector('text=The PDF is not ready.');
    check(true, 'a PDF that cannot be opened says why');
    await page.close();

    // before 20270422000100 is run: the round-2 list, said so, and nothing that needs the update is offered
    const old = await open('mountGst', '[data-testid="gst-row"]', undefined, true);
    await old.waitForSelector('text=appear once the latest database update (20270422000100) is run');
    check((await old.locator('[data-testid="gst-row"]').count()) === 3 && (await old.isDisabled('[data-testid="gst-export-xlsx"]')) && (await old.isDisabled('[data-testid="gst-division"]'))
      && (await old.locator('[data-testid="gst-card"]').nth(2).textContent()).includes('Needs update') && (await old.locator('[data-testid="gst-card"]').first().textContent()).includes('3,500'),
      'without the migration: the invoices and their totals still show; GST received, Sales / Support and the exports wait for it');
    await old.close();
  }

  // ---- GST payment tracker (kept) -------------------------------------------------------------------------------------------------------
  {
    const page = await open('mountGstTracker', '[data-testid="gst-row"]');
    const rows = await page.locator('[data-testid="gst-row"]').allTextContents();
    check(rows[0].includes('Pending') && rows[1].includes('Paid'), 'each invoice shows its GST status', rows);
    check((await page.locator('button[aria-label="Record GST payment for GST/26-27/002"]').count()) === 0, 'a paid GST invoice offers no payment');
    await page.click('button[aria-label="Record GST payment for GST/26-27/001"]');
    await page.fill('#gst-amount', '200');
    await page.click('[data-testid="gst-payment-form"] button[type="submit"]');
    await page.waitForSelector('text=At most');
    check(!(await bodies(page)).some(b => b.path.includes('/payments')), 'more than the GST still due is refused before sending');
    await page.fill('#gst-amount', '90');
    await page.fill('#gst-ref', 'UTR-1');
    await page.click('[data-testid="gst-payment-form"] button[type="submit"]');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="gst-row"]')].some(r => r.textContent.includes('Partially Paid')));
    check((await page.locator('[data-testid="gst-row"]').first().textContent()).includes('90'), 'a part payment shows Partially Paid and the remaining GST');
    await page.close();
  }

  // ---- Customers (its own page) and View History ---------------------------------------------------------------------------------------
  {
    const page = await open('mountCustomers', '[data-testid="ledger-row"]');
    check((await page.locator('[data-testid="ledger-row"]').count()) === 4, 'every customer is listed, one row each');
    const head = await page.locator('table[aria-label="Customers"] thead th').allTextContents();
    check(['Customer name', 'Company', 'Department', 'Business type', 'Contact details', 'Total invoice amount', 'Amount paid', 'Outstanding', 'Payment status'].every(h => head.includes(h)), 'every column asked for', head);
    check((await page.locator('[data-testid="ledger-row"]', { hasText: 'Asha Rao' }).locator('[data-testid="ledger-contact"]').textContent()).includes('9876543210'), 'Contact details show the phone and e-mail');
    const asha = await page.locator('[data-testid="ledger-row"]', { hasText: 'Asha Rao' }).textContent();
    check(asha.includes('Rao Traders') && asha.includes('Wabastore') && asha.includes('Sales and Support') && asha.includes('3,540') && asha.includes('2,180') && asha.includes('1,360') && asha.includes('Partially Paid'),
      'a row: company, department, business type, invoiced, paid, outstanding, status', asha);
    const tones = await page.$$eval('[data-testid="ledger-row"] td:nth-child(9) span', els => els.map(e => `${e.textContent}:${e.className}`));
    check(tones.some(t => t.startsWith('Paid:') && t.includes('emerald')) && tones.some(t => t.startsWith('Partially Paid:') && t.includes('orange')) && tones.some(t => t.startsWith('Unpaid:') && t.includes('rose')),
      'Paid green, Partially Paid orange, Unpaid red', tones);
    const sum = await page.textContent('[data-testid="ledger-summary"]');
    check(sum.includes('4') && sum.includes('5,130') && sum.includes('3,180') && sum.includes('1,950'), 'the totals of the listed customers', sum);
    await page.selectOption('[data-testid="ledger-status"]', 'UNPAID');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ledger-row"]').length === 1);
    check(window_last(await page.evaluate(() => window.__ledgerQueries)).status === 'UNPAID', 'the payment status filter is sent');
    await page.selectOption('[data-testid="ledger-status"]', '');
    await page.selectOption('[data-testid="ledger-division"]', 'SALES');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ledger-row"]').length === 2);
    await page.selectOption('[data-testid="ledger-department"]', { label: 'Wabastore' });
    await page.fill('input[aria-label="Invoices from"]', '2026-11-01');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ledger-row"]').length === 1);
    const lq = window_last(await page.evaluate(() => window.__ledgerQueries));
    check(lq.division === 'SALES' && lq.departmentId === '00000000-0000-4000-8000-000000000001' && lq.from === '2026-11-01', 'Sales / Support, department and date range are sent', lq);
    await page.click('button:has-text("Clear filters")');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ledger-row"]').length === 4);
    await page.fill('input[aria-label="Search customers"]', 'asha');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ledger-row"]').length === 1);
    await page.click('[data-testid="ledger-name"]');
    check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'customer-modal-close' || !!document.activeElement?.closest('[role="dialog"]')), 'opening moves the focus into the dialog');
    await page.waitForSelector('[data-testid="customer-history"] [data-testid="history-invoice"]');
    const hist = await page.textContent('[data-testid="customer-history"]');
    check(hist.includes('GST/26-27/001') && hist.includes('WhatsApp API') && hist.includes('Partially Paid') && hist.includes('Current services') && hist.includes('AI Chatbot'),
      'the name opens the history: invoices, services, payment and GST status, current and previous services');
    const det = await page.textContent('[data-testid="history-details"]');
    check(det.includes('Rao Traders') && det.includes('27ABCDE1234F1Z5') && det.includes('Sales') && det.includes('Wabastore'), 'customer and business details: company, GSTIN, department, Sales / Support', det);
    const summary = await page.textContent('[data-testid="history-summary"]');
    check(summary.includes('Total purchases') && summary.includes('1,180') && summary.includes('500') && summary.includes('680'), 'the summary cards: purchases, invoiced, paid, outstanding', summary);
    const inv = await page.textContent('[data-testid="history-invoice"]');
    check(inv.includes('Wabastore') && inv.includes('680') && inv.includes('CGST') && inv.includes('View Invoice') && inv.includes('Download') && inv.includes('GSTIN 27ABCDE1234F1Z5'),
      'an invoice shows its department, GSTIN, GST split, paid, outstanding, View and Download', inv);
    const tx = await page.locator('[data-testid="history-transaction"]').allTextContents();
    check(tx.length === 2 && tx[0].includes('Received') && tx[0].includes('UTR-77') && tx[1].includes('Awaiting verification'), 'the payment history with dates and methods', tx);
    check((await page.textContent('[data-testid="history-receipts"]')).includes('upi-screenshot.png'), 'the payment receipts are listed');
    await page.click('button[aria-label="Download receipt upi-screenshot.png"]');
    await page.waitForFunction(() => !!window.__receipt);
    check((await page.evaluate(() => window.__receipt)) === '/pipeline/payment-proofs/r1/url?action=download', 'a receipt downloads through its short-lived link');
    const adj = await page.textContent('[data-testid="history-adjustments"]');
    check(adj.includes('Payment rejected') && adj.includes('UTR-BAD') && adj.includes('does not record discounts'), 'adjustments are listed, and the page says the CRM records no discounts', adj);
    await page.click('button[aria-label="Download invoice GST/26-27/001"]');
    await page.waitForFunction(() => (window.__pdf || []).some(x => x.includes('action=download')));
    check(true, 'Download asks for the invoice PDF as a download');
    // the same dialog: a dialog with a Close button, Escape closes it, the focus goes back to the name, the page behind keeps its search
    check(await page.evaluate(() => { const d = document.querySelector('[data-testid="customer-modal"] [role="dialog"]'); return !!d && d.getAttribute('aria-modal') === 'true'; }), 'the history is a modal dialog');
    check(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), 'the focus stays inside the dialog');
    check(await page.evaluate(() => document.body.style.overflow === 'hidden'), 'the page behind does not scroll while the dialog is open');
    check(await page.evaluate(() => getComputedStyle(document.querySelector('.acc-modal-panel')).animationName !== 'none'), 'the dialog fades and scales in');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="customer-modal"]', { state: 'detached' });
    check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'ledger-name'), 'Escape closes it and the focus returns to the customer name');
    await page.click('button[aria-label="View history of Asha Rao"]');
    await page.waitForSelector('[data-testid="customer-modal"] [data-testid="history-invoice"]');
    check((await page.locator('[data-testid="customer-history"]').count()) === 1, 'View History opens the same customer details');
    await page.click('[data-testid="customer-modal-close"]');
    await page.waitForSelector('[data-testid="customer-modal"]', { state: 'detached' });
    check((await page.inputValue('input[aria-label="Search customers"]')) === 'asha' && (await page.locator('[data-testid="ledger-row"]').count()) === 1, 'Close returns to the table with the search kept');
    await page.fill('input[aria-label="Search customers"]', 'bina');
    // the Asha search also has one row: wait for Bina's
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ledger-row"]').length === 1 && document.querySelector('[data-testid="ledger-row"]').textContent.includes('Bina'));
    check((await page.textContent('[data-testid="ledger-row"]')).includes('No invoice'), 'a customer without an invoice says so');
    await page.click('button[aria-label="View history of Bina Shah"]');
    await page.waitForSelector('text=No previous purchase history available for this customer.');
    check(true, 'a customer without purchases gets the empty message');
    await page.close();

    // before 20270422000100 is run: the round-2 list, said so
    const old = await open('mountCustomers', '[data-testid="desk-customer-row"]', undefined, true);
    check((await old.locator('[data-testid="desk-customer-row"]').count()) === 2 && (await old.textContent('[data-testid="desk-customers"]')).includes('20270422000100'),
      'without the migration: the earlier customer list, with a note that the rest needs the update');
    await old.click('button[aria-label="View purchase history of Asha Rao"]');
    await old.waitForSelector('[data-testid="customer-history"] [data-testid="history-invoice"]');
    check(true, 'View History still opens');
    await old.close();
  }

  // ---- phone width ----------------------------------------------------------------------------------------------------------------------
  {
    for (const [mount, sel, name] of [['mountGst', '[data-testid="gst-row"]', 'GST'], ['mountGstTracker', '[data-testid="gst-row"]', 'GST payment tracker'], ['mountDeptCards', '[data-testid="department-box-other"]', 'Department cards'], ['mountCustomers', '[data-testid="ledger-row"]', 'Customers'], ['mountDeptIncome', '[data-testid="desk-income-row"]', 'Department Income'], ['mountExpenses', '[data-testid="desk-expense-row"]', 'Expenses']]) {
      const page = await open(mount, sel, { width: 390, height: 800 });
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      check(sw <= 392, `the ${name} page does not scroll sideways at phone width (tables scroll inside their card)`, sw);
      await page.close();
    }
  }
  console.log(`ACCOUNTS DESK UI: ${passed} checks passed`);
} finally {
  await browser.close();
}
