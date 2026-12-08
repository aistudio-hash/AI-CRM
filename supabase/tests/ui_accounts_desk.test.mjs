// Browser test of the authorised accountant's desk (20270323000100, 20270421000100): Add Income Manually (department, Sales / Support, client,
// payment method; Other with its name; what is sent), the department cards' "Manually Add Income", Department Income with Other last, the
// finance e-mail address inside Finance e-mails only, expenses booked to "<department> – Sales / Support" or Other, the GST dashboard (cards,
// status tabs, department / date / client filters, colours, View Invoice), the older GST payment tracker, Customers with View History (summary,
// invoices with paid / outstanding / status, transactions; the empty message; Back keeps the search).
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
    { invoiceId: 'i1', customerId: 'c1', invoiceNumber: 'INV/26-27/001', invoiceDate: '2026-11-01', customerName: 'Asha Rao', businessName: 'Rao Traders', gstin: '27ABCDE1234F1Z5', departmentId: W, department: 'Wabastore', taxable: 1000, cgst: 90, sgst: 90, igst: 0, totalGst: 180, total: 1180, amountPaid: 1180, balance: 0, pending: 0, status: 'PAID', taxTreatment: 'INTRA', paidOn: '2026-11-03' },
    { invoiceId: 'i3', customerId: 'c1', invoiceNumber: 'INV/26-27/002', invoiceDate: '2026-11-10', customerName: 'Asha Rao', businessName: 'Rao Traders', gstin: '27ABCDE1234F1Z5', departmentId: W, department: 'Wabastore', taxable: 2000, cgst: 180, sgst: 180, igst: 0, totalGst: 360, total: 2360, amountPaid: 1000, balance: 1360, pending: 0, status: 'PARTIAL', taxTreatment: 'INTRA', paidOn: null },
    { invoiceId: 'i4', customerId: 'c3', invoiceNumber: 'INV/26-27/003', invoiceDate: '2026-11-15', customerName: 'Chetan Iyer', businessName: null, gstin: null, departmentId: T, department: 'Wabatalk', taxable: 500, cgst: 0, sgst: 0, igst: 90, totalGst: 90, total: 590, amountPaid: 0, balance: 590, pending: 0, status: 'UNPAID', taxTreatment: 'INTER', paidOn: null }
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
    if (p === '/accounts/desk/manual-income' && method === 'POST') {
      const other = body.department === 'OTHER';
      const e = { id: `m${manual.length + 1}`, departmentId: other ? null : body.department, department: other ? 'Other' : 'Wabastore', otherName: other ? body.otherName : null, isOther: other, division: body.division ?? null, clientName: body.clientName, paymentMethod: body.paymentMethod, date: body.date, amount: body.amount, source: body.clientName, description: body.description, reference: body.reference, status: 'ACTIVE', voidReason: null, createdBy: 'Accountant', createdAt: new Date().toISOString(), replayed: false };
      manual.unshift(e);
      return json(e, 201);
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
    if (p === '/accounts/desk/gst-invoices') {
      const q = Object.fromEntries(u.searchParams);
      window.__gstQueries.push(q);
      const base = gstItems.filter(r => (!q.departmentId || r.departmentId === q.departmentId) && (!q.from || r.invoiceDate >= q.from) && (!q.to || r.invoiceDate <= q.to)
        && (!q.search || r.customerName.toLowerCase().includes(q.search.toLowerCase())));
      const items = base.filter(r => !q.status || r.status === q.status);
      const sum = k => base.reduce((a, r) => a + r[k], 0);
      return json({ items, total: items.length, counts: { ALL: base.length, PAID: base.filter(r => r.status === 'PAID').length, PARTIAL: base.filter(r => r.status === 'PARTIAL').length, UNPAID: base.filter(r => r.status === 'UNPAID').length },
        summary: { taxable: sum('taxable'), gst: sum('totalGst'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), invoiced: sum('total'), paid: sum('amountPaid'), unpaid: sum('balance') }, page: 1, pageSize: 25 });
    }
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
      invoices: [{ invoiceId: 'i1', invoiceNumber: 'GST/26-27/001', invoiceDate: '2026-11-01', amount: 1180, taxable: 1000, gst: 180, cgst: 90, sgst: 90, igst: 0, department: 'Wabastore', amountPaid: 500, outstanding: 680, cancelled: false, paymentStatus: 'PARTIAL', paidOn: null, gstStatus: 'PARTIAL', gstRemaining: 90, items: [{ name: 'WhatsApp API', particulars: 'WhatsApp API setup', serviceCode: 'WHATSAPP_API', amount: 1180, gst: 180 }] }],
      transactions: [{ key: 'CP:1', date: '2026-11-02T10:00:00Z', type: 'INITIAL_SALE', amount: 500, status: 'COLLECTED', method: 'UPI', reference: 'UTR-77', service: 'WhatsApp API', department: 'Wabastore' },
                     { key: 'CP:2', date: '2026-11-05T10:00:00Z', type: 'INITIAL_SALE', amount: 680, status: 'PENDING', method: 'BANK_TRANSFER', reference: null, service: 'WhatsApp API', department: 'Wabastore' }],
      summary: { purchases: 1, billed: 1180, paid: 500, outstanding: 680, invoiced: 1180, invoiceCount: 1 },
      services: [{ serviceCode: 'WHATSAPP_API', name: 'WhatsApp API', plan: 'Gold', price: 1000, billingCycle: 'MONTHLY', status: 'LIVE', startedOn: '2026-11-02', renewsOn: '2026-12-02', current: true },
                 { serviceCode: 'AI_CHATBOT', name: 'AI Chatbot', plan: null, price: null, billingCycle: null, status: 'EXPIRED', startedOn: '2025-01-01', renewsOn: null, current: false }],
      hasHistory: true });
    if (p === '/accounts/desk/customers/c2/history') return json({ customer: { customerId: 'c2', name: 'Bina Shah', company: null, phone: null, email: 'bina@example.com', customerCode: 'C-2', customerSince: null, stage: 'CUSTOMER' }, orders: [], invoices: [], services: [], hasHistory: false });
    return json({ code: 'NOT_FOUND', message: 'no' }, 404);
  };
};

const open = async (mount, waitFor, vp = { width: 1280, height: 900 }) => {
  const page = await browser.newPage({ viewport: vp });
  page.on('pageerror', e => console.log('pageerror:', e.message.slice(0, 300)));
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div>`);
  await page.evaluate(apiScript);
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
    check(true, 'the authorised accountant sees Add Income Manually and an empty manual list');
    await page.click('[data-testid="add-income-manually"]');
    await page.waitForSelector('[data-testid="manual-income-form"]');
    await page.fill('#mi-amount', '1500');
    await page.fill('#mi-client', 'Rao Traders');
    await page.click('button:has-text("Save income")');
    await page.waitForSelector('text=Choose the department.');
    check((await bodies(page)).length === 0, 'without a department nothing is sent and the field says so');
    const options = await page.locator('#mi-dept option').allTextContents();
    check(options[options.length - 1] === 'Other' && options.includes('Wabastore'), 'the department list ends with Other', options);
    await page.selectOption('#mi-dept', 'OTHER');
    await page.click('button:has-text("Save income")');
    await page.waitForSelector('text=Type the department or income category name.');
    await page.fill('#mi-other', 'Consulting');
    await page.fill('#mi-amount', '-5');
    await page.click('button:has-text("Save income")');
    await page.waitForSelector('text=Please fix the highlighted fields.');
    check((await bodies(page)).length === 0, 'a negative amount is refused before sending');
    await page.fill('#mi-amount', '750.50');
    await page.fill('#mi-ref', 'UTR-55');
    await page.click('button:has-text("Save income")');
    await page.waitForSelector('text=Choose the payment method.');
    check((await bodies(page)).length === 0, 'the payment method is required');
    check((await page.locator('#mi-side').count()) === 0, 'Other has no Sales or Support choice');
    await page.selectOption('#mi-method', 'BANK_TRANSFER');
    await page.click('button:has-text("Save income")');
    await page.waitForSelector('[data-testid="manual-income-row"]');
    const sent = (await bodies(page)).find(b => b.path === '/accounts/desk/manual-income');
    check(sent && sent.body.department === 'OTHER' && sent.body.otherName === 'Consulting' && sent.body.amount === 750.5 && sent.body.reference === 'UTR-55' && sent.body.clientName === 'Rao Traders'
      && sent.body.paymentMethod === 'BANK_TRANSFER' && !sent.body.division && /^[0-9a-f-]{36}$/.test(sent.body.requestId), 'Other income is sent with its name, client, method, amount, reference and a request id', sent);
    await page.waitForSelector('text=added to Other');
    check(true, 'a confirmation names the amount and where it was added');
    check((await page.textContent('[data-testid="manual-income-sum"]')).includes('750.50'), 'and appears in the manual income list with its total');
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
    await page.selectOption('#mi-method', 'CASH');
    await page.click('button:has-text("Save income")');
    await page.waitForSelector('text=Choose Sales or Support.');
    check(!(await bodies(page)).some(b => b.path === '/accounts/desk/manual-income'), 'a department with Sales and Support needs the side');
    await page.selectOption('#mi-side', 'SUPPORT');
    await page.click('button:has-text("Save income")');
    await page.waitForFunction(() => document.querySelector('[data-testid="desk-income-total"]')?.textContent?.includes('6,000'));
    const sentDept = (await bodies(page)).find(b => b.path === '/accounts/desk/manual-income');
    check(sentDept.body.division === 'SUPPORT' && sentDept.body.department === '00000000-0000-4000-8000-000000000001', 'the side is sent with the department', sentDept);
    check(true, 'the department total updates at once after saving');
    await page.close();
  }

  // ---- Department cards: Manually Add Income on each card, Other without the business detail -------------------------------------------------
  {
    const page = await open('mountDeptCards', '[data-testid="department-box-other"]');
    check((await page.locator('[data-testid="dept-add-income"]').count()) === 3, 'every department card, Other included, has Manually Add Income');
    check((await page.textContent('[data-testid="department-box-other"]')).includes('500'), 'the Other card shows its expenses');
    check((await page.locator('[data-testid="department-box-other"] button[aria-label^="Open"]').count()) === 0, 'Other opens no Sales / Support business detail');
    await page.click('button[aria-label="Manually add income to Wabatalk"]');
    await page.waitForSelector('[data-testid="manual-income-form"]');
    await page.waitForFunction(() => document.querySelector('#mi-side')?.value === 'SUPPORT');
    check((await page.inputValue('#mi-dept')) === '00000000-0000-4000-8000-000000000002', 'the card pre-selects its department, and a one-side department its side');
    await page.close();
    const plain = await open('mountDeptCardsPlain', '[data-testid="department-box"]');
    await plain.waitForTimeout(300);
    check((await plain.locator('[data-testid="dept-add-income"]').count()) === 0, 'other accountants get no Manually Add Income on the cards');
    await plain.close();
  }

  // ---- Finance e-mail address -----------------------------------------------------------------------------------------------------------
  {
    const page = await open('mountMails', '[data-testid="finance-email-address"]');
    check((await page.textContent('[data-testid="finance-email-address"]')) === 'accounts@amuwa.com', 'the finance e-mail address is shown in the Finance e-mails section');
    check((await page.textContent('[data-testid="finance-email-card"]')).includes('billing@amuwa.com'), 'with the invoices sender when it differs');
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

  // ---- GST dashboard --------------------------------------------------------------------------------------------------------------------
  {
    const page = await open('mountGst', '[data-testid="gst-row"]');
    const cards = await page.locator('[data-testid="gst-card"]').allTextContents();
    check(cards.length === 5 && cards[0].includes('3,500') && cards[1].includes('630') && cards[2].includes('4,130') && cards[3].includes('2,180') && cards[4].includes('1,950'),
      'the cards: taxable, GST, invoiced, paid, unpaid (from the invoices, not hard-coded)', cards);
    const head = await page.locator('table[aria-label="GST invoices"] thead th').allTextContents();
    check(['Invoice number', 'Client name', 'Department', 'Invoice date', 'GSTIN', 'Taxable amount', 'CGST', 'SGST', 'IGST', 'Total GST', 'Total invoice amount', 'Payment status', 'Action'].every(h => head.includes(h)), 'every column asked for', head);
    const tones = await page.$$eval('[data-testid="gst-status"] span:first-child', els => els.map(e => `${e.textContent}:${e.className}`));
    check(tones.some(t => t.startsWith('Paid:') && t.includes('emerald')) && tones.some(t => t.startsWith('Partially Paid:') && t.includes('orange')) && tones.some(t => t.startsWith('Unpaid:') && t.includes('rose')),
      'Paid green, Partially Paid orange, Unpaid red', tones);
    check((await page.textContent('[data-testid="gst-tab-PARTIAL"]')).includes('1') && (await page.textContent('[data-testid="gst-tab-ALL"]')).includes('3'), 'each tab shows its count');
    await page.click('[data-testid="gst-tab-UNPAID"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 1);
    check((await page.textContent('[data-testid="gst-row"]')).includes('INV/26-27/003') && (await page.locator('[data-testid="gst-card"]').first().textContent()).includes('3,500'), 'Unpaid lists only the unpaid invoice; the cards keep every status');
    await page.click('[data-testid="gst-tab-ALL"]');
    await page.selectOption('select[aria-label="Filter by department"]', { label: 'Wabastore' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 2);
    check(window_last(await page.evaluate(() => window.__gstQueries)).departmentId === '00000000-0000-4000-8000-000000000001', 'the department filter sends the department id');
    await page.fill('input[aria-label="Invoice date from"]', '2026-11-05');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 1);
    check(window_last(await page.evaluate(() => window.__gstQueries)).from === '2026-11-05', 'the date range is sent');
    await page.click('button:has-text("Clear filters")');
    await page.fill('input[aria-label^="Search by client"]', 'chetan');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="gst-row"]').length === 1);
    check((await page.textContent('[data-testid="gst-row"]')).includes('Chetan') && (await page.textContent('[data-testid="gst-row"]')).includes('Not given'), 'the client search, and an invoice without GSTIN says so');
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

  // ---- Customers and View History ------------------------------------------------------------------------------------------------------
  {
    const page = await open('mountCustomers', '[data-testid="desk-customer-row"]');
    check((await page.locator('[data-testid="desk-customer-row"]').count()) === 2, 'the customers are listed');
    await page.fill('input[aria-label="Search customers"]', 'asha');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="desk-customer-row"]').length === 1);
    await page.click('button[aria-label="View purchase history of Asha Rao"]');
    await page.waitForSelector('[data-testid="customer-history"] [data-testid="history-invoice"]');
    const hist = await page.textContent('[data-testid="customer-history"]');
    check(hist.includes('GST/26-27/001') && hist.includes('WhatsApp API') && hist.includes('Partially Paid') && hist.includes('Current services') && hist.includes('AI Chatbot'),
      'View History shows the invoices, services, payment and GST status, current and previous services');
    const summary = await page.textContent('[data-testid="history-summary"]');
    check(summary.includes('Total purchases') && summary.includes('1,180') && summary.includes('500') && summary.includes('680'), 'the summary cards: purchases, invoiced, paid, outstanding', summary);
    const inv = await page.textContent('[data-testid="history-invoice"]');
    check(inv.includes('Wabastore') && inv.includes('680') && inv.includes('CGST') && inv.includes('View Invoice'), 'an invoice shows its department, GST split, paid, outstanding and View Invoice', inv);
    const tx = await page.locator('[data-testid="history-transaction"]').allTextContents();
    check(tx.length === 2 && tx[0].includes('Received') && tx[0].includes('UTR-77') && tx[1].includes('Awaiting verification'), 'the transaction history', tx);
    await page.click('button:has-text("Back to customers")');
    await page.waitForSelector('[data-testid="desk-customers"]:not(.hidden)');
    check((await page.inputValue('input[aria-label="Search customers"]')) === 'asha' && (await page.locator('[data-testid="desk-customer-row"]').count()) === 1, 'Back returns to the table with the search kept');
    await page.fill('input[aria-label="Search customers"]', '');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="desk-customer-row"]').length === 2);
    await page.click('button[aria-label="View purchase history of Bina Shah"]');
    await page.waitForSelector('text=No previous purchase history available for this customer.');
    check(true, 'a customer without purchases gets the empty message');
    await page.close();
  }

  // ---- phone width ----------------------------------------------------------------------------------------------------------------------
  {
    for (const [mount, sel, name] of [['mountGst', '[data-testid="gst-row"]', 'GST'], ['mountGstTracker', '[data-testid="gst-row"]', 'GST payment tracker'], ['mountDeptCards', '[data-testid="department-box-other"]', 'Department cards'], ['mountCustomers', '[data-testid="desk-customer-row"]', 'Customers'], ['mountDeptIncome', '[data-testid="desk-income-row"]', 'Department Income'], ['mountExpenses', '[data-testid="desk-expense-row"]', 'Expenses']]) {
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
