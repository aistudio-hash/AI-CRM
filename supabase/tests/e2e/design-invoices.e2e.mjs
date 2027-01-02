// Amuwa Design Studio's Upload Invoice in a real browser against the local stack (run-design-invoices.sh; docs/DESIGN_STUDIO_INVOICES.md).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright-core', '/opt/node-tools/node_modules/playwright-core', '/opt/npm-tools/node_modules/playwright', 'playwright']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the Design Studio invoices browser test did not run'); process.exit(0); }
const BASE = process.env.E2E_BASE, OUT = process.argv[2] || '.';
const db = new pg.Pool();
const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
let step = 0, current;
const errors = [];
const fail = async m => { await current?.screenshot({ path: `${OUT}/fail.png`, fullPage: true }).catch(() => {}); console.error('FAILED:', m, JSON.stringify(errors.slice(-5))); await browser.close(); process.exit(1); };
for (const ev of ['unhandledRejection', 'uncaughtException']) process.on(ev, e => fail(String(e?.message ?? e).split('\n').slice(0, 5).join(' | ')));
const expect = async (c, m, extra) => (c ? console.log(`ok ${++step} - ${m}`) : fail(m + (extra === undefined ? '' : ' ' + JSON.stringify(extra))));

const rows = fs.readFileSync(process.env.LIST, 'utf8').split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Who') && !l.startsWith('|---'))
  .map(l => l.split('|').slice(1, -1).map(c => c.trim())).map(([who, , email, password]) => ({ who, email, password })).filter(r => r.password && r.password !== '-');
// two Department Heads of the seed: one becomes Amuwa Design Studio's (the department and the role decide, never the e-mail)
const heads = (await db.query(`select p.email, p.id, d.slug from public.profiles p join public.departments d on d.id = p.department_id
  where p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE' and not coalesce(p.is_operations_head, false) order by (d.slug = 'designstudio') desc, (d.slug = 'hr'), d.slug`)).rows.filter(h => rows.some(r => r.email === h.email));
const mine = heads[0], other = heads.find(h => h.id !== mine.id && !['designstudio', 'hr', 'accounts'].includes(h.slug));
if (mine.slug !== 'designstudio') await db.query(`update public.profiles set department_id = (select id from public.departments where slug = 'designstudio'), team_id = null, head_division = null where id = $1`, [mine.id]);
const pass = e => ({ email: e, password: rows.find(r => r.email === e).password });

const signIn = async (a, p) => {
  if (!p) { const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, timezoneId: 'Asia/Kolkata', acceptDownloads: true }); p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${a.email}: ${e.message}`)); }
  current = p;
  await p.goto(BASE + '/login');
  await p.getByPlaceholder('name@amuwa.com').fill(a.email); await p.locator('input[type="password"]').first().fill(a.password); await p.locator('form button[type="submit"]').click();
  await p.locator('aside button').first().waitFor({ state: 'attached', timeout: 60000 }); await p.waitForTimeout(1200);
  for (let i = 0; i < 4; i++) { const b = p.getByRole('button', { name: /^(Close|Not now|Later|Got it|Dismiss|Skip|Maybe later)/ }); if (await b.first().isVisible().catch(() => false)) await b.first().click().catch(() => {}); else break; }
  return p;
};
const token = p => p.evaluate(() => { for (const st of [localStorage, sessionStorage]) for (const k of Object.keys(st)) { try { const v = JSON.parse(st.getItem(k)); if (v?.access_token) return v.access_token; } catch { /* next */ } } return null; });
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64');
const f = (name, mimeType, buffer) => ({ name, mimeType, buffer });
const rowsOf = p => p.getByTestId('invoice-row');

const h = await signIn(pass(mine.email));
const entry = h.locator('aside button', { hasText: /^Upload Invoice/ });
await expect(await entry.count() === 1, 'the Design Studio Department Head has Upload Invoice in the sidebar'); await entry.click();
await h.getByText('No invoices uploaded yet.').waitFor();
await h.getByTestId('invoice-files').setInputFiles([f('January Client Invoice.pdf', 'application/pdf', pdf), f('Design Services Invoice.png', 'image/png', png), f('notes.txt', 'text/plain', Buffer.from('x')), f('fake.pdf', 'application/pdf', Buffer.from('not a pdf'))]);
await expect(await h.getByTestId('invoice-draft').count() === 3 && await h.getByText(/notes\.txt: only PDF, JPG and PNG/).isVisible(), 'several files at once; another type is refused by name');
const first = h.getByTestId('invoice-draft').first();
await first.getByLabel(/^Invoice number/).fill('DS-001'); await first.getByLabel(/^Client name/).fill('Sample Client'); await first.getByLabel(/^Invoice date/).fill('2027-01-02');
await h.screenshot({ path: `${OUT}/1-choose-invoices.png` });
await h.getByRole('button', { name: 'Upload 3 invoices' }).click(); await h.getByText('2 invoices uploaded.').waitFor({ timeout: 30000 });
await expect(await h.getByTestId('invoice-draft').count() === 1 && await h.getByText('This is not a real PDF, JPG or PNG file.').isVisible(), 'a file that is not a PDF stays with its reason; the others are stored');
await h.getByRole('button', { name: 'Remove fake.pdf' }).click();
await h.getByTestId('invoice-files').setInputFiles([f('December Project Invoice.pdf', 'application/pdf', pdf)]); await h.getByRole('button', { name: 'Upload 1 invoice' }).click();
await h.getByText('3 invoices', { exact: true }).waitFor();
await expect(await rowsOf(h).count() === 3 && /DS-001.*Sample Client.*02 Jan 2027/s.test(await rowsOf(h).filter({ hasText: 'January' }).innerText()), 'more files are added, none is replaced; number, client and date are shown');
await h.waitForTimeout(4500); await h.screenshot({ path: `${OUT}/2-uploaded-invoices.png` });
await h.reload(); await h.getByText('3 invoices', { exact: true }).waitFor({ timeout: 30000 }); await expect(true, 'still there after a refresh');
await h.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); await signIn(pass(mine.email), h); await entry.click(); await h.getByText('3 invoices', { exact: true }).waitFor(); await expect(true, 'and after signing out and in');
await h.getByRole('button', { name: 'View Design Services Invoice' }).click(); const img = h.getByRole('dialog').locator('img'); await img.waitFor();
await h.waitForTimeout(600); await expect(await img.evaluate(i => i.naturalWidth) === 10, 'View shows the picture'); await h.keyboard.press('Escape');
await h.getByRole('button', { name: 'View January Client Invoice' }).click(); const src = await h.getByRole('dialog').locator('iframe').getAttribute('src');
await expect(Buffer.from(await (await fetch(src)).arrayBuffer()).equals(pdf), 'View opens the PDF in the preview'); await h.keyboard.press('Escape');
const [dl] = await Promise.all([h.waitForEvent('download'), h.getByRole('button', { name: 'Download January Client Invoice' }).click()]); await dl.saveAs(`${OUT}/dl.pdf`);
await expect(dl.suggestedFilename() === 'January Client Invoice.pdf' && fs.readFileSync(`${OUT}/dl.pdf`).equals(pdf), 'Download gives the original file under its own name', dl.suggestedFilename());
fs.unlinkSync(`${OUT}/dl.pdf`);
const del = h.getByRole('button', { name: 'Delete December Project Invoice' }); await del.click(); await h.getByText('Delete this invoice?').waitFor(); await h.screenshot({ path: `${OUT}/3-delete-confirmation.png` });
await h.getByRole('button', { name: /^Cancel/ }).last().click(); await expect(await rowsOf(h).count() === 3, 'Delete asks first; Cancel keeps it');
await del.click(); await h.getByRole('button', { name: 'Delete invoice', exact: true }).click(); await h.getByText('2 invoices', { exact: true }).waitFor(); await expect(true, 'confirmed, it is gone; the others stay');
await h.setViewportSize({ width: 390, height: 844 }); await h.waitForTimeout(600);
await expect(await h.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone'); await h.screenshot({ path: `${OUT}/4-phone.png`, fullPage: true });

const s = await signIn({ email: 'root@amuwa.com', password: process.env.SA_PASSWORD });
await s.locator('aside button', { hasText: /^Money and reports/ }).first().click(); await s.getByRole('tab', { name: 'Design Studio invoices' }).or(s.getByRole('button', { name: 'Design Studio invoices' })).first().click();
await s.getByText('2 invoices', { exact: true }).waitFor(); await expect(true, 'the Super Admin sees them under Money and reports');
const o = await signIn(pass(other.email));
await expect(await o.locator('aside button', { hasText: /^Upload Invoice/ }).count() === 0, `another Department Head (${other.slug}) has no such entry`);
const r = await fetch(`${BASE}/api/v1/design-studio/invoices`, { headers: { authorization: `Bearer ${await token(o)}` } });
await expect(r.status === 403, 'and is refused by the server', r.status);
await expect(errors.length === 0, 'no error in any page', errors);
console.log(`=== ${step} DESIGN STUDIO INVOICES BROWSER CHECKS PASSED ===`);
await browser.close(); await db.end();
