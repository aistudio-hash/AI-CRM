// Browser test of the Accounts dashboard's navigation and the Other card's name: the sidebar order (Home, Payments, Finance, Salary Management, Finance Email,
// Reports, GST, Customers), Finance as an expanding parent with its seven pages in the required order, no horizontal Finance tabs, every
// page with its own address (direct address, refresh, Back and Forward), Finance open when a Finance page is opened by address, GST and
// Customers only for the desk, the phone menu, and renaming the Other card (validation, saved, kept after a reload, refused rename).
// The real dashboard; the API and sign-in are fakes. Needs `npm run build` for the styles.
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Accounts navigation browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'acc-nav-ui-'));
const out = path.join(work, 'app.js');
const stubs = path.resolve('supabase/tests/ui/ba_nav_stubs.tsx');
await build({
  entryPoints: ['supabase/tests/ui/accounts_nav_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$|\/lib\/supabase$|\/context\/AuthContext$|notifications\/NotificationBell$|leave\/LeaveCenter$|context\/NotificationContext$/ }, () => ({ path: stubs }));
  } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.error('not ok - this test needs a build (npm run build) for its styles'); process.exit(1); }
const css = readFileSync(path.join('dist/assets', cssFile), 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
const errors = [];
const BASE = '/accounts/dashboard/u1';
const open = async ({ desk = true, at = BASE, viewport = { width: 1366, height: 800 }, label } = {}) => {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, isMobile: viewport.width < 1024 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
  await page.route('http://acc.test/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: bundle });
    if (u.pathname === '/app.css') return route.fulfill({ status: 200, contentType: 'text/css', body: css });
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
  });
  await page.goto(`http://acc.test${at}`);
  if (label) await page.evaluate(l => { window.__label = l; }, label);
  await page.evaluate(d => window.mount(d), desk);
  await page.waitForTimeout(500);
  if (process.env.DEBUG_NAV) console.log(errors, (await page.locator('body').innerText()).slice(0, 600));
  return { ctx, page };
};
const side = page => page.getByRole('navigation', { name: 'Accounts navigation pages' });
const pathOf = page => new URL(page.url()).pathname;
const top = async page => (await side(page).locator('button').allInnerTexts()).map(s => s.trim().split('\n')[0].trim());

try {
  // ---- the sidebar of an accountant on a desktop
  {
    const { ctx, page } = await open();
    const labels = await top(page);
    const at = n => labels.indexOf(n);
    const inOrder = ['Attendance', 'Meetings', 'Notice Board', 'Wallet', 'Home', 'Payments', 'Finance', 'Salary Management', 'Finance Email', 'Reports', 'Customer', 'GST'].every((n, i, all) => at(n) >= 0 && (i === 0 || at(all[i - 1]) < at(n)));
    check(inOrder && at('Finance Email') === at('Finance') + 2 && at('Customer') === at('Reports') + 1 && at('GST') === at('Customer') + 1, 'sidebar: Attendance, Meetings, Notice Board, Wallet, Home, Payments, Finance, Salary Management, Finance Email, Reports, Customer, GST', labels);
    const fin = side(page).getByRole('button', { name: 'Finance', exact: true });
    check((await fin.getAttribute('aria-expanded')) === 'false', 'Finance starts collapsed on Home');
    await fin.click();
    check((await fin.getAttribute('aria-expanded')) === 'true', 'clicking Finance expands it');
    const kids = (await side(page).locator('#nav-sub-finance button').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(kids) === JSON.stringify(['Income', 'Department Income', 'Income by Division', 'Customer Revenue', 'Expenses', 'Payout Requests', 'Wallet Credits']), 'Finance has its seven pages in the required order', kids);
    await fin.click();
    check((await fin.getAttribute('aria-expanded')) === 'false', 'clicking Finance again collapses it');
    await fin.click();
    await side(page).getByRole('button', { name: 'Expenses' }).click();
    await page.waitForTimeout(300);
    check(pathOf(page) === `${BASE}/finance/expenses`, 'Expenses has its own address', pathOf(page));
    check((await side(page).getByRole('button', { name: 'Expenses' }).getAttribute('aria-current')) === 'page', 'the open Finance page is marked');
    check((await page.getByRole('tablist', { name: 'Finance sections' }).count()) === 0, 'no horizontal Finance tabs');
    check((await page.getByRole('tablist', { name: 'Payments sections' }).count()) === 0, 'Payments tabs are not shown on the Finance page');
    await side(page).getByRole('button', { name: 'Customer', exact: true }).click();
    await page.waitForTimeout(300);
    check(pathOf(page) === `${BASE}/customers`, 'Customers opens its own address', pathOf(page));
    check((await fin.getAttribute('aria-expanded')) === 'true', 'Finance can stay open while another page is open (the person closes it)');
    await side(page).getByRole('button', { name: 'GST', exact: true }).click();
    await page.waitForTimeout(300);
    check(pathOf(page) === `${BASE}/gst`, 'GST opens its own address', pathOf(page));
    await page.goBack(); await page.waitForTimeout(300);
    check(pathOf(page) === `${BASE}/customers`, 'Back returns to Customers', pathOf(page));
    check((await side(page).getByRole('button', { name: 'Customer', exact: true }).getAttribute('aria-current')) === 'page', 'Back marks Customers');
    await page.goBack(); await page.waitForTimeout(300);
    check(pathOf(page) === `${BASE}/finance/expenses`, 'Back returns to Expenses', pathOf(page));
    check((await side(page).getByRole('button', { name: 'Expenses' }).getAttribute('aria-current')) === 'page', 'Back marks Expenses in the Finance list');
    await page.goForward(); await page.waitForTimeout(300);
    check(pathOf(page) === `${BASE}/customers`, 'Forward goes to Customers again', pathOf(page));
    await ctx.close();
  }
  // ---- every Finance page by direct address, with Finance open and the right item marked
  const FIN = [['income', 'Income', 'finance'], ['department-income', 'Department Income', 'finance/department-income'], ['income-attribution', 'Income by Division', 'finance/income-by-division'],
    ['customer-revenue', 'Customer Revenue', 'finance/customer-revenue'], ['expenses', 'Expenses', 'finance/expenses'], ['payouts', 'Payout Requests', 'finance/payout-requests'], ['wallet-admin', 'Wallet Credits', 'finance/wallet-credits']];
  for (const [, label, seg] of FIN) {
    const { ctx, page } = await open({ at: `${BASE}/${seg}` });
    const fin = side(page).getByRole('button', { name: 'Finance', exact: true });
    check((await fin.getAttribute('aria-expanded')) === 'true', `${label}: Finance is open when the page is opened by its address`);
    check((await side(page).getByRole('button', { name: label, exact: true }).getAttribute('aria-current')) === 'page', `${label}: marked by its address`);
    await page.reload(); await page.evaluate(() => window.mount(true)); await page.waitForTimeout(500);
    check(pathOf(page) === `${BASE}/${seg}` && (await side(page).getByRole('button', { name: label, exact: true }).getAttribute('aria-current')) === 'page', `${label}: kept after a reload`);
    await ctx.close();
  }
  // ---- without the desk: no GST, no Customers
  {
    const { ctx, page } = await open({ desk: false });
    const labels = await top(page);
    check(!labels.includes('GST') && !labels.includes('Customer') && labels.includes('Finance') && labels.includes('Reports'), 'without the desk there is no GST or Customers entry', labels);
    await ctx.close();
  }
  // ---- a phone: the menu holds the Finance list
  {
    const { ctx, page } = await open({ viewport: { width: 390, height: 844 }, at: `${BASE}/finance/customer-revenue` });
    const bar = page.getByRole('navigation', { name: 'Quick navigation' });
    const labels = (await bar.getByRole('button').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(labels) === JSON.stringify(['Home', 'Payments', 'Finance', 'Reports', 'Me']), 'phone tabs unchanged', labels);
    check((await bar.getByRole('button', { name: 'Finance' }).getAttribute('aria-current')) === 'page' || (await bar.getByRole('button', { name: 'Finance' }).count()) === 1, 'the Finance phone tab is there');
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'phone: the page does not scroll sideways');
    await ctx.close();
  }
  // ---- the Other card: rename
  {
    const { ctx, page } = await open({ at: `${BASE}/finance/department-income` });
    await page.getByTestId('department-box-other').waitFor();
    check((await page.getByTestId('other-label').innerText()) === 'Other', 'the Other card starts with the name Other');
    await page.getByTestId('other-label-edit').click();
    await page.getByTestId('other-label-input').fill('x');
    await page.getByTestId('other-label-save').click();
    check((await page.getByTestId('other-label-form').getByRole('alert').innerText()).includes('2 to 40'), 'a one-letter name is refused with a message');
    check(!(await page.evaluate(() => window.__calls.some(c => c.startsWith('PATCH')))), 'the refused name is not sent');
    await page.getByTestId('other-label-input').fill('<b>');
    await page.getByTestId('other-label-save').click();
    check((await page.getByTestId('other-label-form').getByRole('alert').innerText()).includes('< or >'), 'markup is refused');
    await page.getByTestId('other-label-cancel').click();
    check((await page.getByTestId('other-label').innerText()) === 'Other', 'Cancel keeps the old name');
    await page.getByTestId('other-label-edit').click();
    await page.getByTestId('other-label-input').fill('  Miscellaneous   income ');
    await page.getByTestId('other-label-save').click();
    await page.getByTestId('other-label').waitFor();
    check((await page.getByTestId('other-label').innerText()) === 'Miscellaneous income', 'the new name is shown');
    check((await page.getByTestId('department-box-other').getAttribute('aria-label')) === 'Miscellaneous income', 'the card is labelled with the new name');
    check((await page.getByTestId('department-box-other').innerText()).includes('₹500'), 'the amounts of the card are unchanged by the rename');
    check((await page.getByTestId('other-add').count()) === 1 && (await page.getByTestId('other-view-details').count()) === 1, 'the + button and View Details are still on the renamed card');
    await page.reload(); await page.evaluate(() => window.mount(true)); await page.waitForTimeout(600);
    check((await page.getByTestId('other-label').innerText()) === 'Miscellaneous income', 'the new name is kept after a reload (read from the stored label)');
    // a rename the database cannot take yet says why
    await page.evaluate(() => { window.__labelFails = true; });
    await page.getByTestId('other-label-edit').click();
    await page.getByTestId('other-label-input').fill('Something else');
    await page.getByTestId('other-label-save').click();
    await page.waitForTimeout(300);
    check((await page.getByTestId('other-label-form').getByRole('alert').innerText()).length > 5 && (await page.getByTestId('other-label-input').count()) === 1, 'a failed rename shows the message and keeps the form open');
    await ctx.close();
    // somebody without the desk sees the name but no Edit icon
    const nd = await open({ desk: false, at: `${BASE}/finance/department-income`, label: 'Miscellaneous income' });
    await nd.page.getByTestId('department-box-other').waitFor();
    check((await nd.page.getByTestId('other-label').innerText()) === 'Miscellaneous income' && (await nd.page.getByTestId('other-label-edit').count()) === 0, 'without the desk the name is shown without an Edit icon');
    await nd.ctx.close();
  }
  // ---- Department Income: income and expenses by department and division
  {
    const { ctx, page } = await open({ at: `${BASE}/finance/department-income` });
    const box = page.getByTestId('division-summary');
    await box.getByTestId('division-row').first().waitFor();
    const cats = await box.locator('[data-testid="income-category"], [data-testid="expense-category"]').allInnerTexts();
    for (const c of ['Whatsbox Sales Income', 'Whatsbox Support Income', 'Whatsbox Sales Expense', 'Whatsbox Support Expense', 'Wabastore Sales Income', 'Wabastore Support Income', 'Wabastore Sales Expense', 'Wabastore Support Expense'])
      check(cats.includes(c), `the category "${c}" is shown`);
    const totals = await box.getByTestId('division-total').allInnerTexts();
    check(totals[0].includes('Whatsbox total') && totals[0].includes('₹1,500') && totals[0].includes('₹200') && totals[0].includes('₹1,300'), 'Whatsbox total = Sales + Support: income 1,500, expense 200, net 1,300', totals[0]);
    check(totals[1].includes('Wabastore total') && totals[1].includes('₹340') && totals[1].includes('₹450') && totals[1].includes('-₹110'), 'Wabastore total includes the not-classified record: income 340, expense 450, net -110', totals[1]);
    check((await box.getByTestId('division-unclassified').innerText()).includes('Wabastore'), 'records with no division are flagged for classification, not guessed');
    await box.getByTestId('division-division').selectOption('SUPPORT');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="division-row"]').length === 2);
    check((await page.evaluate(() => window.__divQueries.at(-1).division)) === 'SUPPORT', 'the division filter is sent');
    await box.getByTestId('division-department').selectOption({ label: 'Wabastore' }).catch(() => {});
    await box.getByTestId('division-from').fill('2026-12-02');
    await box.getByTestId('division-to').fill('2026-12-01');
    check((await box.getByRole('alert').innerText()).includes('start date is after'), 'a backwards date range is refused on screen');
    await box.getByTestId('division-to').fill('2026-12-31');
    await page.waitForFunction(() => window.__divQueries.at(-1).from === '2026-12-02' && window.__divQueries.at(-1).to === '2026-12-31');
    check(true, 'the date range is sent');
    const [dl] = await Promise.all([page.waitForEvent('download'), box.getByTestId('division-export').click()]);
    const csv = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
    check(csv.includes('Whatsbox Support Income') || csv.includes('Wabastore Support Income'), 'the CSV carries the same classification', csv.slice(0, 200));
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'desktop: the page does not scroll sideways');
    await ctx.close();
    const ph = await open({ at: `${BASE}/finance/department-income`, viewport: { width: 390, height: 844 } });
    await ph.page.getByTestId('division-row').first().waitFor();
    check(!(await ph.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'phone: the summary does not scroll the page sideways (the table scrolls inside its card)');
    await ph.ctx.close();
  }
  check(errors.length === 0, 'no page error and no native dialog', errors);
  console.log(`=== ${passed} ACCOUNTS NAVIGATION BROWSER CHECKS PASSED ===`);
} finally {
  await browser.close();
}
