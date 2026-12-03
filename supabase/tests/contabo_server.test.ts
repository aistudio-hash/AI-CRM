/**
 * The CRM as a Node.js server on a Contabo VPS (deploy/contabo, docs/DEPLOYMENT_CONTABO.md): the schedules, the static files, the caller's
 * address and the request flow. No database, no network. Run: npm run test:unit
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobsDueAt, minuteKey, startScheduler, type ScheduledJob } from '../../deploy/contabo/scheduler.js';
import { contentTypeFor, resolveInside, staticResponse } from '../../deploy/contabo/files.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
const at = (iso: string) => new Date(iso);
const names = (d: Date) => jobsDueAt(d).join(',');

// ---- the three crons of wrangler.jsonc, now checked by the server --------------------------------------------------------------
check(names(at('2026-12-01T03:30:00Z')) === 'dispatch,reminders', 'the automations run at 03:30 UTC (09:00 IST), and the 5-minute reminders too');
check(names(at('2026-12-01T05:00:20Z')) === 'dispatch,reminders', 'and at 05:00 UTC (10:30 IST); a tick a few seconds late is still that minute');
check(names(at('2026-12-01T03:35:00Z')) === 'reminders' && names(at('2026-12-01T12:05:00Z')) === 'reminders', 'every other 5-minute mark runs only the reminders');
check(names(at('2026-12-01T03:31:00Z')) === '' && names(at('2026-12-01T05:01:00Z')) === '' && names(at('2026-12-01T04:30:00Z')) === 'reminders', 'other minutes run nothing, and 04:30 is only a reminder mark (the automations are 03:30 and 05:00)');
let dispatches = 0;
for (let m = 0; m < 24 * 60; m++) if (jobsDueAt(new Date(Date.UTC(2026, 11, 1, 0, m))).includes('dispatch')) dispatches++;
check(dispatches === 2, 'two automation runs a day', dispatches);
let reminders = 0;
for (let m = 0; m < 24 * 60; m++) if (jobsDueAt(new Date(Date.UTC(2026, 11, 1, 0, m))).includes('reminders')) reminders++;
check(reminders === 288, 'a reminder run every 5 minutes: 288 a day', reminders);

// ---- the scheduler runs a job once per minute, and a failure never stops it -----------------------------------------------------
{
  let clock = at('2026-12-01T03:29:50Z');
  const ran: string[] = [];
  const logs: string[] = [];
  const handle = startScheduler(
    async (job: ScheduledJob, when: Date) => {
      ran.push(`${job}@${minuteKey(when)}`);
      if (job === 'dispatch') throw new Error('boom');
    },
    { tickMs: 5, now: () => clock, log: l => logs.push(l) }
  );
  await new Promise(r => setTimeout(r, 30));
  check(ran.length === 0, 'nothing runs at 03:29');
  clock = at('2026-12-01T03:30:05Z');
  await new Promise(r => setTimeout(r, 40));
  check(ran.join() === 'dispatch@2026-12-01T03:30,reminders@2026-12-01T03:30', 'both jobs of 03:30 run, each once, although the timer ticked many times', ran);
  check(logs.some(l => l.includes('[cron] dispatch failed: boom')), 'a failing job is logged', logs);
  clock = at('2026-12-01T03:35:00Z');
  await new Promise(r => setTimeout(r, 40));
  check(ran.length === 3 && ran[2] === 'reminders@2026-12-01T03:35', 'the next mark still runs after a failure', ran);
  handle.stop();
  clock = at('2026-12-01T03:40:00Z');
  await new Promise(r => setTimeout(r, 30));
  check(ran.length === 3, 'a stopped scheduler runs nothing');
}

// ---- static files: the same rules as Cloudflare's assets and public/_headers -----------------------------------------------------
const root = mkdtempSync(join(tmpdir(), 'crm-dist-'));
mkdirSync(join(root, 'assets'));
mkdirSync(join(root, 'documentation'));
writeFileSync(join(root, 'index.html'), '<html>app</html>');
writeFileSync(join(root, 'sw.js'), '// sw');
writeFileSync(join(root, 'assets', 'app-123.js'), 'console.log(1)');
writeFileSync(join(root, 'documentation', 'index.html'), '<html>docs</html>');
writeFileSync(join(root, 'secret.txt'), 'inside');
const outside = join(root, '..', 'crm-outside-secret.txt');
writeFileSync(outside, 'must never be served');

check(resolveInside(root, '/index.html') === join(root, 'index.html'), 'a normal path resolves inside the folder');
check(resolveInside(root, '/../crm-outside-secret.txt') === null && resolveInside(root, '/%2e%2e/crm-outside-secret.txt') === null && resolveInside(root, '/assets/../../crm-outside-secret.txt') === null, 'paths that leave the folder are refused, encoded or not');
check(resolveInside(root, '/a\0b') === null && resolveInside(root, '/a%00b') === null && resolveInside(root, '/..\\x') === null && resolveInside(root, '/%E0%A4%A') === null, 'a NUL byte, a backslash and a broken escape are refused');
check(contentTypeFor('a.js').startsWith('text/javascript') && contentTypeFor('a.webmanifest').includes('manifest') && contentTypeFor('x.unknown') === 'application/octet-stream', 'content types');

const page = await staticResponse(root, '/index.html', 'GET');
check(page?.status === 200 && (await page.text()) === '<html>app</html>' && page.headers.get('content-type')?.startsWith('text/html') === true, 'a file is served with its type');
check(page?.headers.get('x-frame-options') === 'DENY' && !!page.headers.get('content-security-policy') && !!page.headers.get('strict-transport-security'), 'static files carry the security headers of public/_headers');
check(page?.headers.get('cache-control') === 'public, max-age=0, must-revalidate', 'a page is revalidated');
const asset = await staticResponse(root, '/assets/app-123.js', 'GET');
check(asset?.headers.get('cache-control') === 'public, max-age=31536000, immutable', 'a built asset is cached for a year');
const sw = await staticResponse(root, '/sw.js', 'GET');
check(sw?.headers.get('cache-control') === 'no-cache' && sw.headers.get('service-worker-allowed') === '/', 'the service worker is always checked for a new version');
const again = await staticResponse(root, '/index.html', 'GET', page?.headers.get('etag'));
check(again?.status === 304, 'an unchanged file answers 304');
const head = await staticResponse(root, '/index.html', 'HEAD');
check(head?.status === 200 && (await head.text()) === '' && head.headers.get('content-length') === '16', 'HEAD has no body');
const dir = await staticResponse(root, '/documentation', 'GET');
check(dir?.status === 308 && dir.headers.get('location') === '/documentation/', 'a folder without the closing slash is redirected to it');
const dirIndex = await staticResponse(root, '/documentation/', 'GET');
check(dirIndex?.status === 200 && (await dirIndex.text()) === '<html>docs</html>', 'a folder answers its index.html');
check((await staticResponse(root, '/nope.js', 'GET')) === null && (await staticResponse(root, '/../crm-outside-secret.txt', 'GET')) === null, 'a missing file, and a file outside the folder, are not served');

// ---- the request flow: files first, then the API / the single-page app, with the caller's address from Caddy ------------------------
process.env.DIST_DIR = root;
delete process.env.TRUST_PROXY_HEADERS;
const server = await import('../../deploy/contabo/server.js');
check(process.env.TRUST_PROXY_HEADERS === 'true', 'the server believes the address Caddy forwards unless told otherwise');
check(server.callerAddress('203.0.113.9, 10.0.0.2', '172.18.0.5') === '203.0.113.9', 'the caller is the first X-Forwarded-For address');
check(server.callerAddress(undefined, '::ffff:172.18.0.5') === '172.18.0.5' && server.callerAddress('not-an-ip', undefined) === null && server.callerAddress('x, 1.2.3.4', undefined) === null, 'without a usable forwarded address, the connection\'s own; otherwise none');

const get = (p: string, init?: RequestInit) => server.handle(new Request(`https://crm.example.test${p}`, init), '172.18.0.5');
const home = await get('/');
check(home.status === 200 && (await home.text()) === '<html>app</html>', '/ is index.html');
const route = await get('/leads/42?tab=calls');
check(route.status === 200 && (await route.text()) === '<html>app</html>' && route.headers.get('x-frame-options') === 'DENY', 'a screen of the single-page app answers index.html with the security headers');
const docs = await get('/documentation?x=1');
check(docs.status === 308 && docs.headers.get('location') === '/documentation/?x=1', 'the redirect keeps the query');
const missingAsset = await get('/assets/missing.js');
check(missingAsset.status === 404, 'a missing /assets file stays a 404, never index.html');
const missingApi = await get('/api/nothing');
check(missingApi.status === 404 && ((await missingApi.json()) as { error: { code: string } }).error.code === 'NOT_FOUND', 'an unknown /api path is a JSON 404');
const post = await get('/leads', { method: 'POST', body: '{}' });
check(post.status === 405, 'a POST to a page is refused');
const traversal = await get('/%2e%2e/crm-outside-secret.txt');
check(!(await traversal.text()).includes('must never be served'), 'a crafted path cannot read a file outside dist');
const health = await get('/api/v1/health');
check(health.status === 200 && ((await health.json()) as { success: boolean }).success === true, 'the API answers (health)');

rmSync(root, { recursive: true, force: true });
rmSync(outside, { force: true });
console.log(`\n=== ALL CONTABO SERVER CHECKS PASSED (${passed}) ===`);
