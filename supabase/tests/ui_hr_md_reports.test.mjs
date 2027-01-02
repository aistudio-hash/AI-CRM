// Browser test of HR's reports to the Super Admin (20270719000100): the menu entry shows only for the named HR member; an Excel file is uploaded and
// sent, a Google Sheet link is sent, wrong files and links are refused before anything is sent, a failed upload is cancelled; the Super Admin sees
// the reports with New, edits one in place (20270720000100), opens one and it is no longer new; phone width. Real React and Chromium; the API is faked (rules: hr_md_reports_test.sql).
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the HR reports browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'hmr-ui-'));
const out = path.join(work, 'app.js');
await build({
  entryPoints: ['supabase/tests/ui/hr_md_reports_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/hr_awards_stubs.ts') }));
    b.onResolve({ filter: /\/context\/(AuthContext|LeadStoreContext|NotificationContext)$/ }, () => ({ path: path.resolve('supabase/tests/ui/hr_md_reports_contexts.ts') }));
  } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
const css = cssFile ? readFileSync(path.join('dist/assets', cssFile), 'utf8') : '';


let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
const errors = [];
const calls = [];
const reports = [];
let canSend = true, storageOk = true, pending = null;
const row = (o) => ({ id: `r${reports.length + 1}`, note: null, fileName: null, mimeType: null, sizeBytes: null, senderName: 'Simran Kumari', sentAt: '2027-01-01T05:00:00Z', seenAt: null, updatedAt: null, url: null, ...o });
const editRow = (id, o) => Object.assign(reports.find(r => r.id === id), o, { updatedAt: '2027-01-02T06:30:00Z', seenAt: null });
let replacing = null;
const answer = (method, p, body) => {
  calls.push(`${method} ${p}`);
  if (p === '/hr/md-reports/access') return { canSend, canRead: false };
  if (p === '/hr/md-reports') return { total: reports.length, unseen: reports.filter(r => !r.seenAt).length, page: 1, pageSize: 20, rows: [...reports].reverse() };
  if (p === '/hr/md-reports/link') { const r = row({ kind: 'LINK', title: body.title, note: body.note, url: body.url }); reports.push(r); return r; }
  const patch = method === 'PATCH' && p.match(/^\/hr\/md-reports\/(r\d+)$/);
  if (patch) return editRow(patch[1], body);
  const replace = p.match(/^\/hr\/md-reports\/(r\d+)\/replace$/);
  if (p === '/hr/md-reports/upload' || replace) {
    replacing = replace ? replace[1] : null;
    pending = body;
    return { attachment: { id: 'up1', name: body.fileName, mime: body.mimeType, size: body.sizeBytes }, bucket: 'hr-md-reports', path: 'x', provider: 'R2', token: '', upload: { url: 'http://aw.test/storage/x', headers: { 'Content-Type': body.mimeType } } };
  }
  if (p === '/hr/md-reports/up1/complete' && replacing) return editRow(replacing, pending);
  if (p === '/hr/md-reports/up1/complete') { const r = row({ kind: 'FILE', ...pending }); reports.push(r); return r; }
  if (p === '/hr/md-reports/up1/abort') return null;
  const open = p.match(/^\/hr\/md-reports\/(r\d+)\/open$/);
  if (open) { reports.find(r => r.id === open[1]).seenAt = new Date().toISOString(); return { url: reports.find(r => r.id === open[1]).mimeType === XLSX ? 'http://aw.test/book.xlsx' : reports.find(r => r.id === open[1]).mimeType === 'text/csv' ? 'http://aw.test/book.csv' : 'http://aw.test/opened' }; }
  return p.includes('access') ? {} : [];
};
const open = async (what, viewport = { width: 1280, height: 900 }, uid = 'u-simran') => {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', e => { errors.push(e.message); console.error('page error:', e.message); });
  await page.context().route('http://aw.test/**', async route => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (p.startsWith('/api/v1')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, success: true, data: answer(req.method(), p.slice(7), req.postData() ? JSON.parse(req.postData()) : undefined) }) });
    if (p.startsWith('/storage')) { calls.push(`PUT ${req.headers()['content-type']}`); return route.fulfill({ status: storageOk ? 200 : 500, body: '' }); }
    if (p === '/book.xlsx') return route.fulfill({ status: 200, body: book });
    if (p === '/book.csv') return route.fulfill({ status: 200, body: 'Name,Phone\n"Shah, A",0981\n' });
    if (p === '/opened') return route.fulfill({ status: 200, contentType: 'text/html', body: 'the report' });
    return route.fulfill({ status: 200, contentType: 'text/html',
      body: '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body><div id="root"></div></body></html>' });
  });
  await page.goto('http://aw.test/');
  await page.addScriptTag({ content: bundle });
  await page.evaluate(([w, u]) => { window.__uid = u; window.mount(w); }, [what, uid]);
  return page;
};
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// a small workbook: a date, a percentage and two sheets
const zip = new (require('jszip'))();
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
zip.file('xl/workbook.xml', `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Week" sheetId="1" r:id="a"/><sheet name="Notes" sheetId="2" r:id="b"/></sheets></workbook>`);
zip.file('xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>');
zip.file('xl/styles.xml', `<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="[Red]0.00&quot; days&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/><xf numFmtId="164"/></cellXfs></styleSheet>`);
zip.file('xl/worksheets/sheet1.xml', `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Joined</t></is></c></row><row r="2"><c r="A2" s="1"><v>46388</v></c><c r="B2" s="2"><v>0.85</v></c><c r="C2" s="3"><v>12.5</v></c></row></sheetData></worksheet>`);
zip.file('xl/worksheets/sheet2.xml', `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Second sheet</t></is></c></row></sheetData></worksheet>`);
const book = await zip.generateAsync({ type: 'nodebuffer' });
const excel = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(200, 1)]);
const shots = process.env.UI_SHOTS;

try {
  canSend = false;
  let page = await open('hr', undefined, 'u-other');
  await page.getByText('Home', { exact: true }).last().waitFor();
  await page.waitForTimeout(400);
  check(calls.includes('GET /hr/md-reports/access') && await page.getByText('Submit Reports to Super Admin').count() === 0, 'another HR member does not see the menu entry');
  await page.close();

  canSend = true;
  page = await open('hr');
  await page.waitForFunction(() => document.body.innerHTML.includes('Submit Reports to Super Admin') || document.querySelector('nav button[aria-expanded]'));
  const entry = page.getByRole('button', { name: 'Submit Reports to Super Admin' });
  if (!(await entry.isVisible().catch(() => false))) await page.getByRole('button', { name: /^Reports/ }).first().click();
  await entry.click();
  await page.getByRole('heading', { name: 'Submit Reports to Super Admin' }).waitFor();
  check(true, 'Simran Kumari opens Submit Reports to Super Admin from the menu');
  await page.getByText('You have not sent a report yet.').waitFor();

  const send = page.getByRole('button', { name: 'Send to Super Admin' });
  const alert = page.getByRole('alert');
  await send.click();
  check(/Choose the file/.test(await alert.innerText()), 'nothing is sent without a file');
  await page.getByTestId('report-file').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  check(/Excel file/.test(await alert.innerText()), 'a picture is refused');
  await page.getByTestId('report-file').setInputFiles({ name: 'fake.xlsx', mimeType: XLSX, buffer: Buffer.from('not excel') });
  await send.click();
  await page.getByText(/is not a real XLSX file/).waitFor();
  check(!calls.some(c => c.includes('/upload')), 'a file that is not Excel inside never leaves the browser');

  await page.getByRole('button', { name: 'Remove the file' }).click();
  await page.getByLabel('Report title').fill('');
  await page.getByTestId('report-file').setInputFiles({ name: 'AI Studio week 1.xlsx', mimeType: XLSX, buffer: excel });
  check(await page.getByLabel('Report title').inputValue() === 'AI Studio week 1', 'the title is filled from the file name');
  await page.getByLabel(/Note for the Super Admin/).fill('Please check Friday');
  if (shots) await page.screenshot({ path: path.join(shots, 'hr_submit.png') });
  storageOk = false;
  await send.click();
  await alert.waitFor();
  await page.waitForTimeout(300);
  check(calls.includes('POST /hr/md-reports/up1/abort') && reports.length === 0, 'a failed upload is cancelled and nothing is sent', calls);
  check(await page.getByLabel('Report title').inputValue() === 'AI Studio week 1', 'and what was typed is kept');
  storageOk = true;
  await send.click();
  await page.getByText('Not opened yet').waitFor();
  check(reports.length === 1 && reports[0].note === 'Please check Friday' && calls.includes(`PUT ${XLSX}`), 'the Excel file is uploaded and sent', { reports, calls });

  await page.getByRole('radio', { name: 'Google Sheet link' }).click();
  await page.getByLabel('Report title').fill('Live sheet');
  await page.getByLabel(/^Google Sheet link/).fill('https://example.com/sheet');
  await send.click();
  check(/docs\.google\.com/.test(await alert.innerText()) && reports.length === 1, 'another link is refused');
  await page.getByLabel(/^Google Sheet link/).fill('https://docs.google.com/spreadsheets/d/abc/edit');
  await send.click();
  await page.getByText('Submitted Reports (2)').waitFor();
  check(reports[1].kind === 'LINK', 'the Google Sheet link is sent');

  // --- editing
  const item = t => page.getByTestId('hr-md-report').filter({ hasText: t });
  check(/Excel/.test(await item('AI Studio week 1').innerText()) && /Submitted: 1 Jan 2027, 10:30 am/.test(await item('AI Studio week 1').innerText()) && /Last updated:/.test(await item('AI Studio week 1').innerText()), 'a report shows its type, submission and last update', await item('AI Studio week 1').innerText());
  const [eb, ob] = [await page.getByRole('button', { name: 'Edit Live sheet' }).boundingBox(), await page.getByRole('button', { name: 'Open Live sheet' }).boundingBox()];
  check(Math.abs(eb.y - ob.y) < 2, 'Edit and Open are side by side');
  await page.getByRole('button', { name: 'Edit Live sheet' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit report' });
  await dialog.getByLabel('Report title').fill('Live sheet 2');
  await dialog.getByLabel(/^Google Sheet link/).fill('https://example.com/x');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  check(/docs\.google\.com/.test(await dialog.getByRole('alert').innerText()) && !calls.some(c => c.startsWith('PATCH')), 'a wrong link is refused in the edit form');
  await dialog.getByLabel(/^Google Sheet link/).fill('https://docs.google.com/spreadsheets/d/new/edit');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await dialog.waitFor({ state: 'detached' });
  await item('Live sheet 2').waitFor();
  check(reports.length === 2 && reports[1].url.endsWith('/new/edit') && /Last updated: 2 Jan 2027/.test(await item('Live sheet 2').innerText()), 'the edit is saved in the same report');
  await page.getByRole('button', { name: 'Edit AI Studio week 1' }).click();
  await dialog.getByTestId('replace-file').setInputFiles({ name: 'week 1 corrected.xlsx', mimeType: XLSX, buffer: excel });
  if (shots) await page.screenshot({ path: path.join(shots, 'hr_edit.png') });
  storageOk = false;
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await dialog.getByRole('alert').waitFor();
  check(reports[0].fileName === 'AI Studio week 1.xlsx', 'a failed upload leaves the report as it was');
  storageOk = true;
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await dialog.waitFor({ state: 'detached' });
  check(reports.length === 2 && reports[0].fileName === 'week 1 corrected.xlsx', 'a new file replaces the old one in the same report');
  if (shots) await page.screenshot({ path: path.join(shots, 'hr_list.png'), fullPage: true });
  await page.close();

  page = await open('sa');
  await page.getByRole('heading', { name: 'HR Reviews of AI Studio' }).waitFor();
  const items = page.getByTestId('hr-md-report');
  await items.first().waitFor();
  check(await items.count() === 2 && await page.getByText('Updated', { exact: true }).count() === 2 && await page.getByRole('button', { name: /^Edit/ }).count() === 0, 'the Super Admin sees both as updated, and cannot edit');
  if (shots) await page.screenshot({ path: path.join(shots, 'sa_reviews.png') });
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open Live sheet 2' }).click();
  const tab = await popup;
  await tab.waitForURL('**/opened');
  await page.waitForFunction(() => [...document.querySelectorAll('span')].filter(s => s.textContent === 'Updated').length === 1);
  check(true, 'opening one shows it in a new tab and it is no longer new');
  await page.getByRole('button', { name: 'Open AI Studio week 1' }).click();
  const viewer = page.getByRole('dialog', { name: 'AI Studio week 1' });
  await viewer.getByText('Joined').waitFor();
  const cells = await viewer.getByRole('cell').allInnerTexts();
  check(cells.includes('01 Jan 2027') && cells.includes('85%') && cells.includes('12.5'), 'an Excel file opens in the CRM with its dates and percentages', cells);
  if (shots) await page.screenshot({ path: path.join(shots, 'sa_viewer.png') });
  await viewer.getByRole('tab', { name: 'Notes' }).click();
  await viewer.getByText('Second sheet').waitFor();
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'detached' });
  check(await page.getByRole('button', { name: 'Download AI Studio week 1' }).isVisible(), 'and can be downloaded');
  reports[0].mimeType = 'text/csv';
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByText(/^CSV/).waitFor();
  await page.getByRole('button', { name: 'Open AI Studio week 1' }).click();
  check(await viewer.getByText('Shah, A').isVisible({ timeout: 3000 }).catch(() => false) || await viewer.getByText('Shah, A').waitFor().then(() => true), 'a CSV file opens in the CRM');
  await page.keyboard.press('Escape');
  await page.close();

  for (const what of ['form', 'sa']) {
    page = await open(what, { width: 360, height: 740 });
    await page.getByTestId('hr-md-report').first().waitFor();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 0, `${what}: fits a 360 px phone`, wide);
    if (shots) await page.screenshot({ path: path.join(shots, `${what}_phone.png`) });
    await page.close();
  }
  check(errors.length === 0, 'no page errors', errors);
  console.log(`=== ${passed} HR REPORTS UI CHECKS PASSED ===`);
} finally { await browser.close(); }
