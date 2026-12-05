// SALES-003: after a form refuses to save, the first invalid field is scrolled into view and focused (real Chromium, a long page, a laptop and a phone).
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the focus-first-invalid browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'focus-first-'));
const out = path.join(work, 'f.js');
await build({ entryPoints: ['src/lib/focusFirstInvalid.ts'], bundle: true, format: 'iife', globalName: 'F', outfile: out, logLevel: 'error' });
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } console.log('ok -', name); passed++; };
const filler = '<div style="height:900px">filler</div>';
// the same markup the forms render: a Field (control id + "<id>-error" line), a control with aria-invalid, a group of choices with data-field-error
const html = (invalid) => `<!doctype html><html><body><form id="f" style="padding:20px">
  <div><label for="lead-name">Name</label><input id="lead-name" ${invalid.name ? 'aria-invalid="true"' : ''}>${invalid.name ? '<p id="lead-name-error">Enter the name.</p>' : ''}</div>
  ${filler}
  <div><label for="lead-phone">Phone</label><input id="lead-phone" ${invalid.phone ? 'aria-invalid="true"' : ''}>${invalid.phone ? '<p id="lead-phone-error">Enter the phone.</p>' : ''}</div>
  ${filler}
  <div id="services"><button type="button" id="svc-1">Service one</button>${invalid.services ? '<p data-field-error>Select at least one service.</p>' : ''}</div>
  ${filler}
  <div role="alert" id="banner">Please fix the highlighted fields.</div>
</form></body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const [label, viewport] of [['laptop', { width: 1366, height: 768 }], ['phone', { width: 390, height: 780 }]]) {
    const page = await browser.newPage({ viewport });
    const run = async (invalid, startAtBottom = true) => {
      await page.setContent(html(invalid));
      await page.addScriptTag({ content: bundle });
      if (startAtBottom) await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.evaluate(() => window.F.focusFirstInvalid(document.getElementById('f')));
      await page.waitForTimeout(900); // the smooth scroll
      return page.evaluate(() => ({ active: document.activeElement?.id || document.activeElement?.tagName, y: window.scrollY, h: window.innerHeight,
        rect: document.activeElement.getBoundingClientRect().toJSON() }));
    };
    // the first of two problems wins, though the page is scrolled to the bottom
    let r = await run({ name: true, phone: true });
    check(r.active === 'lead-name', `${label}: the first invalid field (name) gets the focus, not the later one`, r);
    check(r.rect.top >= 0 && r.rect.bottom <= r.h, `${label}: and it is in view`, r);
    // only a later field is invalid, page at the top
    r = await run({ phone: true }, false);
    check(r.active === 'lead-phone' && r.rect.top >= 0 && r.rect.bottom <= r.h, `${label}: a later invalid field is scrolled to and focused`, r);
    // a group of choices with an error line
    r = await run({ services: true }, false);
    check(r.active === 'svc-1' && r.rect.top >= 0 && r.rect.bottom <= r.h, `${label}: a group (services) focuses its first choice`, r);
    // no field problem at all: the banner is shown, nothing throws
    r = await run({}, false);
    check(r.y > 0, `${label}: with only a banner, the page scrolls to the message`, r);
    await page.close();
  }
  console.log(`=== FOCUS FIRST INVALID BROWSER TESTS PASSED (${passed}) ===`);
} finally {
  await browser.close();
}
