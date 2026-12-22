// Browser test of the CRM side of the voice test for telecalling: HR asks (writes what the candidate should say), cancels a waiting test, listens to the
// recording and records passed or not passed; before the migration is run the section says so quietly.
// Real React components + the app's real stylesheet (npm run build first); the API is an in-page stand-in that follows the real contract.
// Skipped, loudly, when Playwright, Chromium or dist/ are missing.
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the voice test browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the voice test browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const stubs = path.resolve('supabase/tests/ui/hr_designations_stubs.ts');
const supa = path.resolve('supabase/tests/ui/client_journey_supabase_stub.ts');
const work = mkdtempSync(path.join(tmpdir(), 'vt-ui-'));
const out = path.join(work, 'bundle.js');
await build({
  entryPoints: ['supabase/tests/ui/voice_tests_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /\/context\/(AuthContext|DepartmentContext)$/ }, () => ({ path: stubs }));
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: supa }));
  } }]
});
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }


const apiScript = ({ mode }) => {
  window.__posts = [];
  window.__profile = { id: 'hr1', fullName: 'Hema HR', email: 'hr@x.example', role: 'TEAM_MEMBER', status: 'ACTIVE', departmentId: null, teamId: null, department: null, team: null };
  window.__departments = [];
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  const base = { applicationId: 'app-1', requestedAt: '2026-12-20T05:00:00Z', submittedAt: null, reviewedAt: null, note: null, hasAudio: false, sizeBytes: null };
  let items = mode === 'empty' ? [] : mode === 'waiting' ? [{ ...base, id: 'v-wait', prompt: 'Please introduce yourself in Hindi.', status: 'REQUESTED' }]
    : [{ ...base, id: 'v-new', prompt: 'Read this paragraph aloud.', status: 'SUBMITTED', submittedAt: '2026-12-21T06:00:00Z', hasAudio: true, sizeBytes: 900000 },
       { ...base, id: 'v-old', prompt: 'Please introduce yourself in Hindi.', status: 'FAILED', submittedAt: '2026-12-19T06:00:00Z', reviewedAt: '2026-12-19T08:00:00Z', note: 'Too quiet to judge', hasAudio: true, sizeBytes: 800000 }];
  window.fetch = async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const p = u.pathname.replace('/api/v1', '');
    if (p === '/recruiter/applications/app-1/voice-tests' && method === 'GET') {
      if (mode === 'unavailable') return json({ code: 'INTERNAL', message: 'Could not find the function public.recruiter_voice_tests' }, 500);
      return json({ canRequest: !items.some(i => i.status === 'REQUESTED'), items });
    }
    if (p === '/recruiter/applications/app-1/voice-tests' && method === 'POST') {
      const body = JSON.parse(init.body); window.__posts.push({ ask: body });
      items = [{ ...base, id: 'v-asked', prompt: body.prompt, status: 'REQUESTED' }, ...items];
      return json(items[0]);
    }
    let m = p.match(/^\/recruiter\/voice-tests\/([^/]+)\/review$/);
    if (m && method === 'POST') {
      const body = JSON.parse(init.body); window.__posts.push({ review: m[1], body });
      if (mode === 'refuse') return json({ code: 'CONFLICT', message: 'Record a result once the candidate has sent the recording, and only once.' }, 409);
      items = items.map(i => i.id === m[1] ? { ...i, status: body.action === 'CANCEL' ? 'CANCELLED' : body.action, note: body.note ?? null, reviewedAt: '2026-12-22T06:00:00Z' } : i);
      return json(items.find(i => i.id === m[1]));
    }
    m = p.match(/^\/recruiter\/voice-tests\/([^/]+)\/url$/);
    if (m) { window.__posts.push({ listen: m[1] }); return json({ url: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=' }); }
    return json([]);
  };
};
const open = async (mode) => {
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><div id="root"></div></body></html>');
  await page.evaluate(apiScript, { mode });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mountVoice());
  return page;
};
const wait = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000 });
const BOX = '[data-testid="voice-tests"]';
const posts = page => page.evaluate(() => window.__posts);

{ // nothing asked yet: HR writes the prompt and asks
  const page = await open('empty');
  await page.waitForSelector(`${BOX} textarea`);
  check(/No voice test has been asked for yet/.test(await page.innerText(BOX)), 'with nothing asked the section says so and offers the form');
  check(await page.isDisabled(`${BOX} button[type="submit"]`), 'the Ask button is off until the prompt has 10 characters');
  await page.fill(`${BOX} textarea`, 'Too short');
  check(await page.isDisabled(`${BOX} button[type="submit"]`), 'nine characters are not enough');
  await page.fill(`${BOX} textarea`, '  Please introduce yourself in Hindi for one minute.  ');
  await page.click(`${BOX} button[type="submit"]`);
  await wait(page, () => window.__posts.length === 1);
  check(JSON.stringify(await posts(page)) === JSON.stringify([{ ask: { prompt: 'Please introduce yourself in Hindi for one minute.' } }]), 'asking sends the trimmed prompt and nothing else');
  await page.waitForSelector(`${BOX} [data-testid="voice-test"]`);
  const text = await page.innerText(BOX);
  check(/Waiting for the candidate/.test(text) && /Please introduce yourself in Hindi for one minute\./.test(text), 'the new test shows as waiting for the candidate, with what was asked');
  check(await page.locator(`${BOX} textarea`).count() === 0, 'while one waits, the form to ask another is gone');
  await page.close();
}
{ // a waiting test can be cancelled, after a confirmation
  const page = await open('waiting');
  await page.waitForSelector(`${BOX} [data-testid="voice-test"]`);
  check(await page.locator(`${BOX} >> text=Listen to the recording`).count() === 0 && await page.locator(`${BOX} >> text=Passed`).count() === 0, 'a waiting test has nothing to listen to and no result buttons');
  await page.click(`${BOX} >> text=Cancel this voice test`);
  await page.click('text=Keep it');
  check((await posts(page)).length === 0, 'backing out of the confirmation cancels nothing');
  await page.click(`${BOX} >> text=Cancel this voice test`);
  await page.click('button:has-text("Cancel the voice test")');
  await wait(page, () => window.__posts.length === 1);
  check(JSON.stringify(await posts(page)) === JSON.stringify([{ review: 'v-wait', body: { action: 'CANCEL' } }]), 'confirming sends the cancel');
  await wait(page, () => /Cancelled/.test(document.querySelector('[data-testid="voice-tests"]').innerText));
  check(await page.locator(`${BOX} textarea`).count() === 1, 'after cancelling HR can ask again');
  await page.close();
}
{ // a recording arrived: listen, then record the result with a note
  const page = await open('received');
  await page.waitForSelector(`${BOX} [data-testid="voice-test"]`);
  const text = await page.innerText(BOX);
  check(/Recording received/.test(text) && /Not passed/.test(text) && /Too quiet to judge/.test(text), 'the received recording and the earlier result (with its note) are listed');
  check(await page.locator(`${BOX} audio`).count() === 0, 'no recording is fetched until HR asks to listen');
  await page.click(`${BOX} [data-testid="voice-test"]:first-child >> text=Listen to the recording`);
  await page.waitForSelector(`${BOX} audio`);
  check(JSON.stringify(await posts(page)) === JSON.stringify([{ listen: 'v-new' }]) && (await page.getAttribute(`${BOX} audio`, 'src')).startsWith('data:audio/wav'), 'Listen asks the server for the link of that recording and plays it');
  await page.fill(`${BOX} [data-testid="voice-test"]:first-child input`, '  Clear voice, good Hindi ');
  await page.click(`${BOX} [data-testid="voice-test"]:first-child >> text="Passed"`);
  await wait(page, () => window.__posts.length === 2);
  check(JSON.stringify((await posts(page))[1]) === JSON.stringify({ review: 'v-new', body: { action: 'PASSED', note: 'Clear voice, good Hindi' } }), 'Passed sends the result with the trimmed note');
  await wait(page, () => /Clear voice, good Hindi/.test(document.querySelector('[data-testid="voice-tests"] [data-testid="voice-test"]').innerText));
  check(await page.locator(`${BOX} [data-testid="voice-test"]:first-child input`).count() === 0, 'after the result the note field and the result buttons are gone');
  await page.close();
}
{ // the server refuses: its message is shown and nothing changes
  const page = await open('refuse');
  await page.waitForSelector(`${BOX} [data-testid="voice-test"]`);
  await page.click(`${BOX} [data-testid="voice-test"]:first-child >> text="Not passed"`);
  await page.waitForSelector(`${BOX} [role="alert"]`);
  check(/only once/.test(await page.innerText(`${BOX} [role="alert"]`)) && /Recording received/.test(await page.innerText(BOX)), 'a refusal shows the server\'s message and the test stays as it was');
  await page.close();
}
{ // before the migration is run
  const page = await open('unavailable');
  await page.waitForSelector(`${BOX} [role="status"]`);
  const text = await page.innerText(BOX);
  check(/Voice tests are not available/.test(text) && /Retry/.test(text) && await page.locator(`${BOX} textarea`).count() === 0, 'before the migration the section says voice tests are not available, with a Retry, and no form');
  await page.close();
}
await browser.close();
console.log(`=== ${passed} VOICE TEST UI CHECKS PASSED ===`);
