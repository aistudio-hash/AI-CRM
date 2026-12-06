// Telecaller <-> Business Associate synchronisation in two real, separately signed-in browsers (migration 20270327000100; docs/TELECALLER_BA_SYNC.md):
//   QA Telecaller and QA Business Associate each have their own browser context and stay open side by side.
//   1. a lead the Telecaller saved BEFORE the link existed is not assigned; after linking, saving it hands it over
//   2. the Telecaller creates a Hot lead -> it appears on the Business Associate's Assigned Leads without a refresh (and a notification arrives)
//   3. Hot -> Mediocre -> Hot: one lead, the qualification follows on both sides
//   4. "Demo required" -> Demo Required in Demo Management; the BA schedules, confirms, reschedules, adds a summary and completes; the Telecaller's My Demos follows each step
//   5. a second lead: demo scheduled, then cancelled; the cards on both dashboards equal the database; notifications open the right page
//   6. a refresh and a fresh sign-in keep everything; no duplicate lead, contact or demo; another Business Associate and another Telecaller see nothing
// Passwords are made up on every run. Nothing is stored. Screenshots of both dashboards are written to the output folder.
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import pg from 'pg';
import { openPage } from './menuMap.mjs';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright-core', '/opt/node-tools/node_modules/playwright-core', 'playwright']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the synchronisation browser test did not run'); process.exit(0); }

const BASE = process.env.E2E_BASE || 'http://localhost:3060';
const OUT = process.argv[2] || '.';
const SECRET = process.env.JWT_SECRET || 'local-test-secret-that-is-at-least-32-chars';
const PASSWORDS = JSON.parse(process.env.E2E_PASSWORDS || '{}');
const sign = p => {
  const e = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = e({ alg: 'HS256', typ: 'JWT' }), b = e({ iat: 1, exp: 2e9, ...p });
  return `${h}.${b}.${crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url')}`;
};
const db = new pg.Pool();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const idOf = async e => (await q('select id from public.profiles where email=$1', [e]))[0].id;
const api = async (who, method, path, body) => {
  const r = await fetch(BASE + '/api/v1' + path, { method, headers: { authorization: `Bearer ${sign({ sub: who, role: 'authenticated' })}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json();
  return { status: r.status, ...j };
};
const must = async (...a) => { const r = await api(...a); if (!r.success) throw new Error(`${a[1]} ${a[2]} ${JSON.stringify(r)}`); return r.data; };

const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {}).catch(async () => chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }));
let step = 0;
const ok = m => console.log(`ok ${++step} - ${m}`);
const errors = [];
let tcPage, baPage;
const fail = async m => {
  await tcPage?.screenshot({ path: `${OUT}/sync-fail-telecaller.png`, fullPage: true }).catch(() => {});
  await baPage?.screenshot({ path: `${OUT}/sync-fail-ba.png`, fullPage: true }).catch(() => {});
  console.error('FAILED:', m, errors.length ? JSON.stringify(errors.slice(-5)) : '');
  await browser.close();
  process.exit(1);
};
const expect = async (c, m, extra) => (c ? ok(m) : fail(m + (extra === undefined ? '' : ' ' + JSON.stringify(extra))));
const newContext = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/Failed to load resource|fonts\.g|net::ERR/.test(m.text()) && errors.push('console: ' + m.text()));
  return p;
};
const login = async (p, email, ready) => {
  await p.goto(BASE + '/login');
  await p.getByPlaceholder('name@amuwa.com').fill(email);
  await p.locator('input[type="password"]').first().fill(PASSWORDS[email]);
  await p.locator('form button[type="submit"]').click();
  await p.waitForSelector(ready, { timeout: 25000 }).catch(() => fail(`${email} did not reach the expected page (${ready})`));
};
const navItem = (p, label) => p.locator('nav button').filter({ has: p.locator('span', { hasText: new RegExp(`^${label}$`) }) }).first();
// the new menus: supabase/tests/e2e/menuMap.mjs turns an old entry into its workspace and tab
const menu = (p, label) => openPage(p, label);
const row = (p, name) => p.locator('tbody tr', { hasText: name }).first();
const stat = async (p, label) => Number((await p.getByTestId(`stat-${label}`).first().innerText()).split('\n').find(x => /^\d+$/.test(x.trim())) ?? NaN);
const waitRow = (p, name, text, ms = 20000) => p.waitForFunction(([n, t]) => [...document.querySelectorAll('tbody tr')].some(r => r.innerText.includes(n) && r.innerText.includes(t)), [name, text], { timeout: ms });
const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const dayPlus = n => new Date(Date.now() + 5.5 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);

// ------------------------------------------------------------------ fixture (through the API, as the Super Admin): no ids or e-mail addresses are known to the application
const root = await idOf('root@amuwa.com');
const wab = (await must(root, 'GET', '/departments')).find(d => d.slug === 'wabastore');
const salesTeam = (await must(root, 'GET', `/teams?departmentId=${wab.id}`)).find(t => t.name === 'Sales');
const mk = async (email, fullName, subRole) => {
  PASSWORDS[email] = crypto.randomBytes(9).toString('base64url') + '-Aa1';
  return must(root, 'POST', '/users', { email, fullName, password: PASSWORDS[email], role: 'TEAM_MEMBER', teamId: salesTeam.id, salesSubRole: subRole });
};
const TC = 'qa.telecaller@example.com', BA = 'qa.business.associate@example.com', BA2 = 'qa.other.ba@example.com', TC2 = 'qa.other.telecaller@example.com';
const tc = await mk(TC, 'QA Telecaller', 'TELECALLER');
const ba = await mk(BA, 'QA Business Associate', 'BUSINESS_ASSOCIATE');
const ba2 = await mk(BA2, 'QA Other BA', 'BUSINESS_ASSOCIATE');
const tc2 = await mk(TC2, 'QA Other Telecaller', 'TELECALLER');
const svc = (await q('select code, name from crm_services where is_active order by sort_order limit 2'));
// the existing lead of the request: saved before the Telecaller had a Business Associate
const existing = await must(tc.id, 'POST', '/telecaller/leads', { name: 'QA Existing Lead', company: 'Existing Traders', phone: '9811200001', leadSource: 'Cold Call', services: [svc[0].code], leadTemperature: 'WARM', callStatus: 'CONTACTED' });
await expect((await q('select count(*)::int n from ba_contacts where lead_id = $1', [existing.id]))[0].n === 0, 'fixture: the Telecaller\'s existing lead is NOT assigned to any Business Associate (no link yet)');

// ------------------------------------------------------------------ two signed-in browsers
tcPage = await newContext();
baPage = await newContext();
await login(tcPage, TC, 'text=Today\'s Focus');
await login(baPage, BA, 'nav button');
ok('QA Telecaller and QA Business Associate are signed in, each in a separate browser context');
await menu(baPage, 'Assigned Leads');
await baPage.getByRole('heading', { name: 'Assigned Leads' }).waitFor({ timeout: 15000 });
await baPage.getByText('No assigned leads yet').waitFor({ timeout: 15000 }).catch(() => fail('the Business Associate does not start with an empty Assigned Leads page'));
ok('the Business Associate starts with no assigned leads');

// the Department Head / Super Admin link the Telecaller to the Business Associate (the panel is covered by ui_telecaller_links.test.mjs; here: the API they call)
await must(root, 'PATCH', `/telecaller/ba-links/${tc.id}`, { baId: ba.id });
await expect((await q('select ba_id from telecaller_ba_links where telecaller_id = $1', [tc.id]))[0]?.ba_id === ba.id, 'the Telecaller is linked to the Business Associate (a database row, no ids or e-mail addresses in the code)');

// ------------------------------------------------------------------ the existing lead: saving it hands it over (the authorised mechanism: the Telecaller's own Save)
await menu(tcPage, 'Leads');
await row(tcPage, 'QA Existing Lead').waitFor({ timeout: 15000 });
await tcPage.getByRole('button', { name: 'Edit QA Existing Lead' }).click();
await tcPage.locator('#lead-notes').fill('Re-saved after the Business Associate was linked');
await tcPage.getByRole('button', { name: 'Save changes' }).click();
await baPage.getByText('QA Existing Lead').first().waitFor({ timeout: 25000 }).catch(() => fail('the existing lead did not appear on the Business Associate\'s page without a refresh'));
ok('the existing lead was assigned once re-saved, and appeared on the Business Associate\'s open page without a refresh');
await expect((await q('select count(*)::int n from ba_contacts c join customers l on l.id = c.lead_id where l.name = $1', ['QA Existing Lead']))[0].n === 1, 'one contact for the existing lead');

// ------------------------------------------------------------------ 1-3. a Hot lead appears; the qualification follows
await tcPage.getByRole('button', { name: 'Add Lead' }).first().click();
await tcPage.locator('#lead-name').fill('QA Hot Lead');
await tcPage.locator('#lead-company').fill('QA Hot Traders');
await tcPage.locator('#lead-phone').fill('9811200002');
await tcPage.locator('#lead-email').fill('qa.hot@example.com');
await tcPage.locator('#lead-address').fill('12 MG Road, Pune');
await tcPage.getByRole('button', { name: svc[0].name, exact: true }).click();
await tcPage.getByRole('radio', { name: 'Hot' }).click();
await tcPage.locator('#lead-callStatus').selectOption('INTERESTED');
await tcPage.locator('#lead-notes').fill('Wants WhatsApp order updates');
await tcPage.getByRole('button', { name: 'Add Lead' }).last().dblclick();
await waitRow(baPage, 'QA Hot Lead', 'Hot').catch(() => fail('the new Hot lead did not appear on the Business Associate\'s page without a refresh'));
ok('a Hot lead created by the Telecaller appears on the Business Associate\'s Assigned Leads without a refresh');
const hotRow = (await row(baPage, 'QA Hot Lead').innerText());
await expect(/QA Hot Traders/.test(hotRow) && /9811200002/.test(hotRow) && /QA Telecaller/.test(hotRow) && /No demo/.test(hotRow), 'the row shows business, number, source Telecaller and no demo yet', hotRow);
await expect((await q(`select count(*)::int n from notifications where recipient_id = $1 and type = 'BA_NEW_LEAD' and body = 'New Hot Lead received from QA Telecaller.'`, [ba.id]))[0].n >= 1, 'the Business Associate got the in-app notification "New Hot Lead received from QA Telecaller."');
const hot = (await q(`select id from customers where name = 'QA Hot Lead'`))[0];
await expect((await q('select count(*)::int n from customers where name = $1', ['QA Hot Lead']))[0].n === 1, 'one lead record');

// Hot -> Mediocre -> Hot through the UI
const setTemp = async (label) => {
  await tcPage.getByRole('button', { name: 'Edit QA Hot Lead' }).click();
  await tcPage.getByRole('radio', { name: label }).click();
  await tcPage.getByRole('button', { name: 'Save changes' }).click();
  await tcPage.getByRole('dialog').waitFor({ state: 'detached', timeout: 15000 });
};
await setTemp('Mediocre');   // the Warm temperature is labelled Mediocre
await waitRow(baPage, 'QA Hot Lead', 'Mediocre').catch(() => fail('Hot -> Mediocre did not reach the Business Associate without a refresh'));
ok('Hot -> Mediocre shows on the Business Associate\'s dashboard, live');
await setTemp('Hot');
await waitRow(baPage, 'QA Hot Lead', 'Hot');
ok('Mediocre -> Hot shows on the Business Associate\'s dashboard, live');
await expect((await q('select count(*)::int n from ba_contacts where lead_id = $1', [hot.id]))[0].n === 1 && (await q('select count(*)::int n from customers where name = $1', ['QA Hot Lead']))[0].n === 1, 'still one lead and one contact (no duplicate from the qualification changes)');

// Demos › To schedule (the old Demo Management) opens filtered to Demo Required, again on every reload; the old page listed every demo
// status, so the script shows them all to follow a lead through scheduled, rescheduled, completed and cancelled
const allDemoStatuses = p => p.locator('#al-demo').selectOption('');
// ------------------------------------------------------------------ 4. demo required -> scheduled -> rescheduled -> completed
await tcPage.getByRole('button', { name: 'Request a demo for QA Hot Lead' }).click();
await tcPage.locator('#rd-note').fill('Wants to see the QR menu');
await tcPage.getByRole('button', { name: 'Request demo' }).dblclick();
await tcPage.getByText('Demo requested').first().waitFor({ timeout: 15000 });
await menu(baPage, 'Demo Management');
await baPage.getByRole('heading', { name: 'Demo Management' }).waitFor({ timeout: 15000 });
await waitRow(baPage, 'QA Hot Lead', 'Demo Required').catch(() => fail('Demo Required did not reach Demo Management'));
ok('the Telecaller\'s "Demo required" shows as Demo Required in the Business Associate\'s Demo Management');
await allDemoStatuses(baPage);
await expect((await q(`select count(*)::int n from notifications where recipient_id = $1 and type = 'BA_DEMO_REQUIRED' and body = 'New Hot Lead received from QA Telecaller. Demo coordination required.'`, [ba.id]))[0].n === 1, 'one notification: "New Hot Lead received from QA Telecaller. Demo coordination required."');
await menu(tcPage, 'My Demos');
await tcPage.getByRole('heading', { name: 'My Demos' }).waitFor({ timeout: 15000 });
await waitRow(tcPage, 'QA Hot Lead', 'Demo Required');
ok('the same status shows in the Telecaller\'s My Demos');
await baPage.screenshot({ path: `${OUT}/sync-1-ba-demo-required.png`, fullPage: true });
await tcPage.screenshot({ path: `${OUT}/sync-1-telecaller-demo-required.png`, fullPage: true });

const schedDay = dayPlus(2);
await row(baPage, 'QA Hot Lead').getByRole('button', { name: 'Actions for QA Hot Lead' }).click();
await baPage.getByRole('menuitem', { name: 'Schedule Demo' }).click();
await baPage.locator('#dm-date').fill(schedDay);
await baPage.locator('#dm-start').fill('11:00');
await baPage.locator('#dm-end').fill('11:45');
await baPage.locator('#dm-link').fill('https://meet.google.com/qa-sync-demo');
await baPage.getByRole('button', { name: 'Schedule demo' }).last().dblclick();
await waitRow(baPage, 'QA Hot Lead', 'Demo Scheduled').catch(() => fail('the BA row did not show Demo Scheduled'));
ok('the Business Associate schedules the demo: Demo Scheduled with date, time and Meet link');
const sched = await row(baPage, 'QA Hot Lead').innerText();
await expect(/11:00 am/i.test(sched) && /Join Google Meet/.test(sched), 'the BA row shows the demo time and the Join Google Meet link', sched);
await waitRow(tcPage, 'QA Hot Lead', 'Demo Scheduled').catch(() => fail('the Telecaller did not see Demo Scheduled without a refresh'));
const tcSched = await row(tcPage, 'QA Hot Lead').innerText();
await expect(/11:00 am/i.test(tcSched) && /QA Business Associate/.test(tcSched), 'the Telecaller\'s My Demos shows Demo Scheduled, the date, the time and the Business Associate - without a refresh', tcSched);
await expect((await q(`select count(*)::int n from notifications where recipient_id = $1 and type = 'TC_DEMO_SCHEDULED'`, [tc.id]))[0].n === 1, 'the Telecaller got exactly one "demo scheduled" notification');

// confirm, then reschedule
await row(baPage, 'QA Hot Lead').getByRole('button', { name: 'Actions for QA Hot Lead' }).click();
await baPage.getByRole('menuitem', { name: 'Mark Demo Confirmed' }).click();
await waitRow(baPage, 'QA Hot Lead', 'Demo Confirmed');
await waitRow(tcPage, 'QA Hot Lead', 'Demo Confirmed');
ok('Demo Confirmed shows on both dashboards');
await row(baPage, 'QA Hot Lead').getByRole('button', { name: 'Actions for QA Hot Lead' }).click();
await baPage.getByRole('menuitem', { name: 'Reschedule Demo' }).click();
await baPage.locator('#dm-date').fill(dayPlus(3));
await baPage.locator('#dm-start').fill('15:30');
await baPage.locator('#dm-end').fill('16:15');
await baPage.getByRole('button', { name: 'Save changes' }).click();
await waitRow(baPage, 'QA Hot Lead', 'Demo Rescheduled');
await waitRow(tcPage, 'QA Hot Lead', 'Demo Rescheduled');
const tcResched = await row(tcPage, 'QA Hot Lead').innerText();
await expect(/3:30 pm/i.test(tcResched), 'the rescheduled date and time show on the Telecaller\'s My Demos', tcResched);
await expect(/3:30 pm/i.test(await row(baPage, 'QA Hot Lead').innerText()), 'and on the Business Associate\'s Demo Management');

// summary, then completion (the demo must have started: move it into the past the way time would)
await row(baPage, 'QA Hot Lead').getByRole('button', { name: 'Actions for QA Hot Lead' }).click();
await baPage.getByRole('menuitem', { name: 'Add Demo Summary' }).click();
await baPage.locator('#ds-text').fill('Client liked the QR menu and the order screen.');
await baPage.getByRole('button', { name: 'Save summary' }).click();
await baPage.getByText('The demo summary was saved.').waitFor({ timeout: 10000 });
await expect((await q('select feedback from ba_demos where contact_id = (select id from ba_contacts where lead_id = $1)', [hot.id]))[0].feedback.includes('liked the QR menu'), 'the demo summary is saved on the demo');
await q(`update ba_demos set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where contact_id = (select id from ba_contacts where lead_id = $1)`, [hot.id]);
await baPage.reload();
await baPage.getByRole('heading', { name: 'Demo Management' }).waitFor({ timeout: 15000 });
await allDemoStatuses(baPage);
await row(baPage, 'QA Hot Lead').getByRole('button', { name: 'Actions for QA Hot Lead' }).click();
await baPage.getByRole('menuitem', { name: 'Mark Demo Completed' }).click();
await baPage.locator('#dm-fb').fill('Went well');
await baPage.getByRole('button', { name: 'Mark completed' }).click();
await waitRow(baPage, 'QA Hot Lead', 'Demo Completed');
await waitRow(tcPage, 'QA Hot Lead', 'Demo Completed');
ok('Mark Demo Completed: Demo Completed on both dashboards');
await baPage.screenshot({ path: `${OUT}/sync-2-ba-completed.png`, fullPage: true });
await tcPage.screenshot({ path: `${OUT}/sync-2-telecaller-completed.png`, fullPage: true });

// ------------------------------------------------------------------ 5. a separate demo that is cancelled
await menu(tcPage, 'Leads');
await tcPage.getByRole('button', { name: 'Add Lead' }).first().click();
await tcPage.locator('#lead-name').fill('QA Cancel Lead');
await tcPage.locator('#lead-company').fill('QA Cancel Traders');
await tcPage.locator('#lead-phone').fill('9811200003');
await tcPage.getByRole('button', { name: svc[1].name, exact: true }).click();
await tcPage.getByRole('radio', { name: 'Hot' }).click();
await tcPage.locator('#lead-callStatus').selectOption('INTERESTED');
await tcPage.getByRole('button', { name: 'Add Lead' }).last().click();
await tcPage.getByRole('button', { name: 'Request a demo for QA Cancel Lead' }).click();
await tcPage.getByRole('button', { name: 'Request demo' }).click();
await tcPage.getByText('Demo requested').first().waitFor({ timeout: 15000 });
await waitRow(baPage, 'QA Cancel Lead', 'Demo Required');
await row(baPage, 'QA Cancel Lead').getByRole('button', { name: 'Actions for QA Cancel Lead' }).click();
await baPage.getByRole('menuitem', { name: 'Schedule Demo' }).click();
await baPage.locator('#dm-date').fill(dayPlus(5));
await baPage.locator('#dm-start').fill('12:00');
await baPage.locator('#dm-end').fill('12:45');
await baPage.locator('#dm-link').fill('https://meet.google.com/qa-sync-cancel');
await baPage.getByRole('button', { name: 'Schedule demo' }).last().click();
await waitRow(baPage, 'QA Cancel Lead', 'Demo Scheduled');
await row(baPage, 'QA Cancel Lead').getByRole('button', { name: 'Actions for QA Cancel Lead' }).click();
await baPage.getByRole('menuitem', { name: 'Cancel Demo' }).click();
await baPage.getByRole('button', { name: 'Cancel the demo' }).click();
await waitRow(baPage, 'QA Cancel Lead', 'Demo Cancelled');
await menu(tcPage, 'My Demos');
await waitRow(tcPage, 'QA Cancel Lead', 'Demo Cancelled');
ok('a separate demo is cancelled: Demo Cancelled on both dashboards');
await expect((await q(`select count(*)::int n from notifications where recipient_id = $1 and type = 'TC_DEMO_CANCELLED'`, [tc.id]))[0].n === 1, 'the Telecaller got a "demo cancelled" notification');

// ------------------------------------------------------------------ 5b. metrics on both dashboards equal the database
const dbm = (await q(`select
  (select count(*)::int from ba_contacts where assigned_to = $1) total,
  (select count(*)::int from ba_contacts c join customers l on l.id = c.lead_id where c.assigned_to = $1 and l.lead_temperature = 'HOT') hot,
  (select count(*)::int from ba_contacts c join customers l on l.id = c.lead_id where c.assigned_to = $1 and l.lead_temperature = 'WARM') warm,
  (select count(*)::int from ba_demos d join ba_contacts c on c.id = d.contact_id where c.assigned_to = $1 and d.status = 'COMPLETED') done,
  (select count(*)::int from ba_demos d join ba_contacts c on c.id = d.contact_id where c.assigned_to = $1 and d.status = 'CANCELLED') cancelled`, [ba.id]))[0];
await menu(baPage, 'Dashboard');
await baPage.getByTestId('ba-metrics').waitFor({ timeout: 15000 });
await baPage.waitForFunction(() => !document.querySelector('[data-testid="ba-metrics"]')?.innerText.includes('…'), null, { timeout: 15000 });
const m = { total: await stat(baPage, 'total-assigned-leads'), hot: await stat(baPage, 'hot-leads'), warm: await stat(baPage, 'mediocre-leads'), done: await stat(baPage, 'completed-demos'), cancelled: await stat(baPage, 'cancelled-demos') };
await expect(m.total === dbm.total && m.hot === dbm.hot && m.warm === dbm.warm && m.done === dbm.done && m.cancelled === dbm.cancelled && m.total === 3 && m.done === 1 && m.cancelled === 1, 'the Business Associate\'s cards equal the database (3 leads, 1 completed, 1 cancelled)', { m, dbm });
await baPage.screenshot({ path: `${OUT}/sync-3-ba-dashboard.png`, fullPage: true });
await menu(tcPage, 'Home');
await tcPage.getByTestId('tc-demo-metrics').waitFor({ timeout: 15000 });
await tcPage.waitForFunction(() => !document.querySelector('[data-testid="tc-demo-metrics"]')?.innerText.includes('…'), null, { timeout: 15000 });
const tcm = (await q(`select (select count(*)::int from customers where owner_id = $1 and lifecycle_stage = 'LEAD') leads, (select count(*)::int from ba_contacts where telecaller_id = $1 and demo_status is not null) demos`, [tc.id]))[0];
await expect((await stat(tcPage, 'total-leads')) === tcm.leads && (await stat(tcPage, 'my-demos')) === tcm.demos && tcm.demos === 2, 'the Telecaller\'s Total Leads and My Demos equal the database', tcm);
await tcPage.screenshot({ path: `${OUT}/sync-3-telecaller-dashboard.png`, fullPage: true });

// ------------------------------------------------------------------ notifications open the right page
await baPage.locator('header').getByRole('button', { name: /^Notifications/ }).click();   // the bell (the menu has a Notifications entry too)
await baPage.getByRole('button', { name: /Demo required/ }).first().click();
await baPage.getByRole('heading', { name: 'Demo Management' }).waitFor({ timeout: 15000 }).catch(() => fail('a Business Associate notification did not open Demo Management'));
ok('clicking the Business Associate\'s notification opens Demo Management');
await tcPage.locator('header').getByRole('button', { name: /^Notifications/ }).click();
await tcPage.getByRole('button', { name: /Demo cancelled|Demo completed/ }).first().click();
await tcPage.getByRole('heading', { name: 'My Demos' }).waitFor({ timeout: 15000 }).catch(() => fail('a Telecaller notification did not open My Demos'));
ok('clicking the Telecaller\'s notification opens My Demos');

// ------------------------------------------------------------------ 6. refresh, sign out and in again, duplicates, other people
await tcPage.reload(); await baPage.reload();
await tcPage.getByRole('heading', { name: 'My Demos' }).waitFor({ timeout: 15000 });
await baPage.getByRole('heading', { name: 'Demo Management' }).waitFor({ timeout: 15000 });
await allDemoStatuses(baPage);
await waitRow(tcPage, 'QA Hot Lead', 'Demo Completed'); await waitRow(baPage, 'QA Hot Lead', 'Demo Completed');
await waitRow(tcPage, 'QA Cancel Lead', 'Demo Cancelled'); await waitRow(baPage, 'QA Cancel Lead', 'Demo Cancelled');
ok('after a refresh both dashboards show the same statuses');
const tcFresh = await newContext(); const baFresh = await newContext();
await login(tcFresh, TC, 'text=Today\'s Focus'); await login(baFresh, BA, 'nav button');
await menu(tcFresh, 'My Demos'); await menu(baFresh, 'Demo Management');
await allDemoStatuses(baFresh);
await waitRow(tcFresh, 'QA Hot Lead', 'Demo Completed'); await waitRow(baFresh, 'QA Hot Lead', 'Demo Completed');
ok('after signing out and in again (fresh browser sessions) the data is the same');
const dup = (await q(`select (select count(*)::int from customers where name like 'QA % Lead') leads, (select count(*)::int from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'QA % Lead') contacts,
  (select count(*)::int from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'QA % Lead') demos`))[0];
await expect(dup.leads === 3 && dup.contacts === 3 && dup.demos === 2, 'no duplicate lead, contact or demo record anywhere (3 leads, 3 contacts, 2 demos)', dup);
await tcFresh.close(); await baFresh.close();

// another Business Associate and another Telecaller
const ba2Page = await newContext();
await login(ba2Page, BA2, 'nav button');
await menu(ba2Page, 'Assigned Leads');
await ba2Page.getByRole('heading', { name: 'Assigned Leads' }).waitFor({ timeout: 15000 });
await ba2Page.getByText('No assigned leads yet').waitFor({ timeout: 15000 });
await expect(!/QA Hot Lead|QA Cancel Lead|QA Existing Lead/.test(await ba2Page.locator('main').innerText()), 'another Business Associate sees none of these leads');
const other = await api(ba2.id, 'POST', `/ba/contacts/${(await q('select id from ba_contacts where lead_id = $1', [hot.id]))[0].id}/demo-status`, { status: 'FOLLOW_UP_REQUIRED' });
await expect(other.status === 404, 'and cannot change them through the API (404)', other);
await ba2Page.screenshot({ path: `${OUT}/sync-4-other-ba.png`, fullPage: true });
await ba2Page.close();
const tc2Page = await newContext();
await login(tc2Page, TC2, 'text=Today\'s Focus');
await menu(tc2Page, 'My Demos');
await tc2Page.getByText('No demo yet').waitFor({ timeout: 15000 });
ok('another Telecaller\'s My Demos is empty');
await tc2Page.close();
const denied = await api(tc.id, 'GET', '/ba/assigned-leads');
await expect(denied.status === 403, 'a Telecaller cannot open the Business Associate\'s list (403)', denied);

await expect(errors.length === 0, 'no page errors or console errors in any browser', errors);
console.log(`=== ALL TELECALLER / BUSINESS ASSOCIATE SYNC BROWSER TESTS PASSED (${step}) ===`);
await browser.close();
await db.end();
