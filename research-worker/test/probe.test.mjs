// Page probe: what a loaded page shows (booking, WhatsApp, chat, shop, form, mobile fit). Fixture pages only: no network.
import { chromium } from 'playwright-core';
import { probePage } from '../src/probe.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const NOW = '2026-12-03T10:00:00.000Z';
const URL_ = 'https://clinic.example/';
const by = (r, k) => r.find(x => x.key === k);

const FULL = `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
  <a href="https://wa.me/919999999999">Chat on WhatsApp</a>
  <a href="https://calendly.com/clinic/visit">Book an appointment</a>
  <form><input type="email" name="e"><textarea name="m"></textarea><button>Send</button></form>
  <button>Add to cart</button><script src="https://embed.tawk.to/abc/default"></script></body></html>`;
const BARE = `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>Smile Clinic</h1><p>Open 9 to 6.</p></body></html>`;
const WIDE = `<html><body><div style="width:1200px">fixed width page</div></body></html>`;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const run = async html => { await page.setContent(html, { waitUntil: 'domcontentloaded' }); return probePage(page, { url: URL_, now: () => NOW }); };

let r = await run(FULL);
check(['booking', 'whatsapp', 'chat', 'ecommerce', 'contact_form'].every(k => by(r, k)?.state === 'VERIFIED_PRESENT'), 'present signals are found, each with the page as evidence', r.map(x => `${x.key}:${x.state}`));
check(by(r, 'whatsapp').evidenceUrl === URL_ && by(r, 'whatsapp').checkedAt === NOW && /wa\.me/.test(by(r, 'whatsapp').detail), 'a finding carries its evidence address, time and what was seen', by(r, 'whatsapp'));

r = await run(BARE);
check(['booking', 'whatsapp', 'chat', 'ecommerce', 'contact_form'].every(k => by(r, k)?.state === 'NOT_DETECTED'), 'a loaded page without them says Not Detected (not "does not have")', r.map(x => `${x.key}:${x.state}`));

check(by(r, 'mobile')?.state === 'VERIFIED_PRESENT', 'a page that fits a 390 px phone is responsive');
r = await run(WIDE);
check(by(r, 'mobile')?.state === 'NOT_DETECTED' && /390/.test(by(r, 'mobile').detail), 'a fixed-width page is reported with the width it was measured at', by(r, 'mobile'));
check((await page.viewportSize())?.width === 1280, 'the browser window is put back after the phone-size measurement', await page.viewportSize());

await browser.close();
console.log(`${passed} probe checks passed`);
