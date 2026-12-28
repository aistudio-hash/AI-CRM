// Browser test: Super Admin -> Departments -> Accounts Department shows the SAME Accounts figures as Super Admin -> Overview.
// The real components (AccountsDepartmentPanel, CompanyOverview) and the app's real stylesheet (npm run build first). One in-page "database"
// answers every API call the way the real database functions do (supabase/tests/accounts_overview_consistency_test.sql proves that part
// in SQL), so a change made to it must show up on BOTH screens. Also checks that nothing is read from the browser's own storage (where the
// old sample figures lived) and that nothing is made up when there are no records.
// Skipped, loudly, when Playwright, Chromium or dist/ are missing.
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Accounts Department browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the Accounts Department browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');

const stub = path.resolve('supabase/tests/ui/accounts_department_stubs.ts');
const built = await build({
  entryPoints: ['supabase/tests/ui/accounts_department_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'stub-contexts', setup(b) { b.onResolve({ filter: /\/context\/(AuthContext|DepartmentContext|TabContext)$/ }, () => ({ path: stub })); } }]
});
const bundle = built.outputFiles[0].text;

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }

// The in-page database and the API on top of it (same response shapes as the real endpoints).
const apiScript = (role) => {
  window.__user = { role, name: 'Test User' };
  const WABA = '00000000-0000-4000-8000-0000000000a1';
  const WBOX = '00000000-0000-4000-8000-0000000000a2';
  const ACC = '00000000-0000-4000-8000-0000000000a3';
  const depts = [{ id: WABA, name: 'Wabastore', slug: 'wabastore' }, { id: WBOX, name: 'Whatsbox', slug: 'whatsbox' }];
  const today = new Date();
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const monthStart = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
  window.__db = {
    // the figures of the Overview screenshot, used here only as test records
    payments: [{ amount: 25000, paidAt: today.toISOString(), deptId: WABA }],
    expenses: [{ amount: 54034, date: ymd(today), deptId: WABA }, { amount: 38000, date: ymd(today), deptId: WBOX }, { amount: 4134, date: ymd(today), deptId: null }],
    customers: { total: 739, leads: 600, potential: 100, onboarding: 20, customers: 19, lost: 0 },
    pendingRequests: 0
  };
  window.__calls = [];
  window.__storageReads = [];
  const realGet = Storage.prototype.getItem;
  Storage.prototype.getItem = function (k) { window.__storageReads.push(String(k)); return realGet.call(this, k); };

  const sum = a => a.reduce((n, x) => n + x.amount, 0);
  const summary = () => {
    const db = window.__db; const income = sum(db.payments); const expenses = sum(db.expenses);
    return { income, incomeCount: db.payments.length, expenses, expensesPaid: expenses, expensesPending: 0, expenseCount: db.expenses.length, net: income - expenses };
  };
  const byDept = () => depts.map(d => ({ departmentId: d.id, name: d.name, slug: d.slug,
    income: sum(window.__db.payments.filter(p => p.deptId === d.id)), incomeCount: window.__db.payments.filter(p => p.deptId === d.id).length,
    expenses: sum(window.__db.expenses.filter(p => p.deptId === d.id)), expenseCount: window.__db.expenses.filter(p => p.deptId === d.id).length, expensesPending: 0 }));
  const trend = () => {
    const months = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1); const key = monthStart(d);
      const income = i === 0 ? sum(window.__db.payments) : 0; const expenses = i === 0 ? sum(window.__db.expenses) : 0;
      months.push({ month: key, income, expenses, net: income - expenses });
    }
    return { months, expenseCategories: [], firstRecordAt: null };
  };
  const company = () => {
    const db = window.__db; const s = summary(); const t = trend().months;
    return {
      generatedAt: new Date().toISOString(), customers: db.customers,
      money: { incomeThisMonth: s.income, incomeLastMonth: 0, incomeTotal: s.income, expensesThisMonth: s.expenses, expensesLastMonth: 0, expensesTotal: s.expenses, expensesPending: 0,
        pendingConfirmations: db.pendingRequests, pendingConfirmationsAmount: 0, unverifiedPayments: 0, unverifiedPaymentsAmount: 0, outstandingBalance: 0, customersWithBalance: 0 },
      invoices: { count: 0, total: 0, paid: 0, paidAmount: 0, pending: 0, pendingAmount: 0, overdue: 0, overdueAmount: 0 },
      onboarding: { inProgress: 0, withConsultant: 0, byStage: { SALES_CONSULTATION: 0, COLLECT_REQUIREMENTS: 0, SETUP: 0, APPROVAL: 0, HANDOVER: 0, COMPLETED: 0 }, itemsTotal: 0, itemsSaved: 0, itemsVerified: 0, itemsRejected: 0, stalled: 0 },
      tickets: { open: 0, escalated: 0, unassigned: 0, pastSla: 0 },
      departments: byDept().map(d => ({ id: d.departmentId, name: d.name, slug: d.slug, locked: false, generatesRevenue: true, staff: 1, leads: 0, potential: 0, onboarding: 0, customers: 0, lost: 0, records: 0, conversionPct: null,
        income: d.income, incomeThisMonth: d.income, expenses: d.expenses, expensesPending: 0, outstanding: 0, openTickets: 0, pastSla: 0 })),
      trend: t, alerts: [], recentActivity: []
    };
  };
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const p = u.pathname.replace('/api/v1', '');
    window.__calls.push(p);
    if (p === '/accounts/finance/summary') return json(summary());
    if (p === '/accounts/finance/departments') return json(byDept());
    if (p === '/accounts/finance/trend') return json(trend());
    if (p === '/dashboard/company-overview') return role === 'superadmin' ? json(company()) : json({ code: 'FORBIDDEN', message: 'Only the Super Admin can see the company-wide dashboard.' }, 403);
    if (p === '/accounts/invoices') return json({ items: [], total: 7, page: 1, pageSize: 1, sum: 0, paid: 0 });
    if (p === '/departments') return json(depts.concat([{ id: ACC, name: 'Accounts', slug: 'accounts' }]));
    if (p === '/accounts/finance/expenses') return json({ items: window.__db.expenses.map((e, i) => ({ id: 'e' + i, date: e.date, description: 'Recorded expense ' + (i + 1), departmentId: e.deptId, department: null, allocations: [], category: 'Rent', amount: e.amount, status: 'PAID', notes: null, source: 'MANUAL', createdBy: 'Accounts', canChange: true })), total: window.__db.expenses.length, page: 1, pageSize: 15, sum: sum(window.__db.expenses), pending: 0, categories: ['Rent'] });
    if (p === '/accounts/online-payments/settings') return json({ enabled: true, actorId: null, ready: false, canEdit: true, people: [{ id: 'p1', name: 'Neha Accounts' }], server: { ready: true, mode: 'TEST', problem: null } });
    if (p === '/accounts/online-payments') return json({ total: 0, items: [] });
    return json({ code: 'NOT_FOUND', message: 'no' }, 404);
  };
};

const open = async (role, mount) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  page.on('pageerror', e => console.log('pageerror:', e.message.slice(0, 300)));
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="view-a"></div><div id="view-b"></div>`);
  await page.evaluate(apiScript, role);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(m => window[m](), mount);
  return page;
};
const text = (page, sel) => page.innerText(sel).then(t => t.replace(/\s+/g, ' ').trim());
const strip = '[aria-label="Company summary"]';
const SAMPLE_FIGURES = ['91,25,000', '28,37,000', '62,88,000', 'Quarter 3 Real-time Audit', 'Across 6 business departments'];

// ---- 1. Super Admin: Overview (A) and Departments -> Accounts Department (B) --------------------------------------------------------
{
  const page = await open('superadmin', 'mountBoth');
  await page.waitForSelector(`#view-a ${strip}`, { timeout: 8000 });
  await page.waitForSelector(`#view-b ${strip}`, { timeout: 8000 });
  await page.waitForSelector('#view-b [data-testid="card-income"]:not(:has-text("-"))', { timeout: 8000 });

  check((await text(page, '#view-b [data-testid="card-income"]')) === '₹25,000', 'Accounts Department: total gross income is the real ₹25,000');
  check((await text(page, '#view-b [data-testid="card-expenses"]')) === '₹96,168', 'Accounts Department: total expenses are the real ₹96,168 (54,034 + 38,000 + 4,134)');
  check((await text(page, '#view-b [data-testid="card-net"]')) === '-₹71,168', 'Accounts Department: net is income minus expenses, -₹71,168');
  const a = await text(page, `#view-a ${strip}`);
  const b = await text(page, `#view-b ${strip}`);
  check(a === b, 'the "this month" strip is word-for-word the same on the Overview and in the Accounts Department', `\nA: ${a}\nB: ${b}`);
  check(/Customers and leads 739/.test(b) && /Income this month ₹25,000/.test(b) && /Expenses this month ₹96,168/.test(b) && /Net this month -₹71,168/.test(b) && /Awaiting confirmation 0/.test(b),
    'both show 739 customers and leads, ₹25,000 income, ₹96,168 expenses, -₹71,168 net and 0 awaiting confirmation', b);
  const bText = await text(page, '#view-b');
  check(SAMPLE_FIGURES.every(s => !bText.includes(s)), 'none of the old sample figures (₹91,25,000 / ₹28,37,000 / ₹62,88,000, fake audit and department-count labels) appear');
  check(/FINANCIAL YEAR \d{4}-\d{2}/.test(bText) && /Quarter [1-4]/.test(bText), 'the financial year and quarter are worked out from today\'s date');
  check(/1 verified payment across 2 business departments/.test(bText) && /3 expense records/.test(bText), 'the notes under the cards count the real records and departments');

  // The old sample figures lived in the browser's storage: the panel must not read it any more
  const reads = await page.evaluate(() => window.__storageReads.filter(k => /amuwa_crm/.test(k)));
  check(reads.length === 0, 'the Accounts Department reads nothing from browser storage (no amuwa_crm_* keys)', reads.join(','));

  // A change made anywhere (a verified payment, a new expense) shows on both screens at once
  await page.evaluate(() => {
    window.__db.payments.push({ amount: 10000, paidAt: new Date().toISOString(), deptId: '00000000-0000-4000-8000-0000000000a2' });
    window.__db.expenses.push({ amount: 1234, date: new Date().toISOString().slice(0, 10), deptId: null });
    window.dispatchEvent(new CustomEvent('crm:finance-changed'));
  });
  await page.waitForFunction(() => document.querySelector('#view-b [data-testid="card-income"]')?.textContent === '₹35,000', null, { timeout: 5000 });
  check((await text(page, '#view-b [data-testid="card-expenses"]')) === '₹97,402' && (await text(page, '#view-b [data-testid="card-net"]')) === '-₹62,402', 'a new payment and expense update the Accounts Department cards (₹35,000 / ₹97,402 / -₹62,402)');
  await page.waitForFunction(() => /Income this month ₹35,000/.test(document.querySelector('#view-a [aria-label="Company summary"]')?.innerText?.replace(/\s+/g, ' ') ?? ''), null, { timeout: 5000 });
  const a2 = await text(page, `#view-a ${strip}`);
  const b2 = await text(page, `#view-b ${strip}`);
  check(a2 === b2 && /Income this month ₹35,000/.test(b2) && /Expenses this month ₹97,402/.test(b2) && /Net this month -₹62,402/.test(b2), 'after the change both screens still show identical figures', `\nA: ${a2}\nB: ${b2}`);

  // Department Income tab: the real departments with their real earnings and expenses
  await page.click('#view-b button:has-text("Department Income")');
  await page.waitForSelector('#view-b [data-testid="department-box"]', { timeout: 5000 });
  const boxes = await page.$$eval('#view-b [data-testid="department-box"]', els => els.map(e => e.textContent.replace(/\s+/g, ' ')));
  check(boxes.length === 2 && /Wabastore.*₹25,000.*₹54,034/.test(boxes[0]) && /Whatsbox.*₹10,000.*₹38,000/.test(boxes[1]), 'Department Income lists the departments with their real earnings and expenses', boxes.join(' | '));
  // Expenses tab: the real expense records, and the badge on the Invoices tab is the real invoice count
  await page.click('#view-b button:has-text("Expenses")');
  await page.waitForSelector('#view-b :text("Recorded expense 1")', { timeout: 5000 });
  check(!(await text(page, '#view-b')).includes('Corporate'), 'Expenses lists the recorded expenses from the database');
  check(/Invoices & Quotations 7/.test(await text(page, '#view-b')), 'the Invoices & Quotations tab counts the real invoices');
  await page.click('#view-b button:has-text("Invoices")');
  await page.waitForFunction(() => window.__calls.includes('/accounts/invoices'), null, { timeout: 5000 });
  check(true, 'Invoices & Quotations reads the real invoice list');
  await page.close();
}

// ---- 2. No records: zeros and an empty state, never made-up figures -----------------------------------------------------------------
{
  const page = await open('superadmin', 'mountBoth');
  await page.waitForSelector('#view-b [data-testid="card-income"]:not(:has-text("-"))', { timeout: 8000 });
  await page.evaluate(() => {
    window.__db.payments = []; window.__db.expenses = []; window.__db.customers = { total: 0, leads: 0, potential: 0, onboarding: 0, customers: 0, lost: 0 };
    window.dispatchEvent(new CustomEvent('crm:finance-changed'));
  });
  await page.waitForFunction(() => document.querySelector('#view-b [data-testid="card-income"]')?.textContent === '₹0', null, { timeout: 5000 });
  check((await text(page, '#view-b [data-testid="card-expenses"]')) === '₹0' && (await text(page, '#view-b [data-testid="card-net"]')) === '₹0', 'with no records the cards show ₹0');
  const t = await text(page, '#view-b');
  check(/No financial records yet/.test(t), 'with no records an empty-state message is shown');
  check(SAMPLE_FIGURES.every(s => !t.includes(s)), 'with no records no sample figures appear');
  check(/Income this month ₹0/.test(t) && /Customers and leads 0/.test(t) && /Awaiting confirmation 0/.test(t), 'with no records the "this month" strip shows zeros');
  await page.click('#view-b button:has-text("Department Income")');
  await page.waitForSelector('#view-b [data-testid="department-box"]', { timeout: 5000 });
  check((await page.$$eval('#view-b [data-testid="dept-earnings"]', els => els.map(e => e.textContent))).every(x => x === '₹0'), 'with no records every department shows ₹0 earnings');
  await page.close();
}

// ---- 3. Not the Super Admin (an Accounts head): the same real figures, and no company-wide call is made --------------------------------
{
  const page = await open('admin', 'mountDepartmentOnly');
  await page.waitForSelector('#view-b [data-testid="card-income"]:not(:has-text("-"))', { timeout: 8000 });
  check((await text(page, '#view-b [data-testid="card-income"]')) === '₹25,000' && (await text(page, '#view-b [data-testid="card-expenses"]')) === '₹96,168', 'an Accounts head sees the same real totals');
  check(!(await page.evaluate(() => window.__calls)).includes('/dashboard/company-overview'), 'the Super Admin-only company overview is not requested for anyone else');
  check(!(await page.isVisible(`#view-b ${strip}`)), 'the Super Admin\'s "this month" strip is not shown to anyone else');
  check(!(await page.isVisible('#view-b [role="alert"]')), 'and no error is shown for it');
  await page.close();
}

// ---- 4. Departments -> Accounts -> Online Payments: the Super Admin reaches the list and its set-up -------------------------------------
{
  const page = await open('superadmin', 'mountOnlinePayments');
  await page.waitForSelector('#view-b [data-testid="online-payment-status"]', { timeout: 8000 });
  check(await page.getByLabel('Automatic payments are booked under').isEnabled() && await page.getByRole('button', { name: 'Save' }).isVisible(), 'the Super Admin can set up online payments from the Accounts department');
  await page.close();
}

await browser.close();
console.log(`${passed} Accounts Department browser checks passed`);
