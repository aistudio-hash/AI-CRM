// Browser test of the client's proposal website (src/components/quotations/PublicProposalPage.tsx) against a fake public API: the four parts in
// order, a #section link scrolling after load, research shown only when there is some, each identified problem with a NEW service (never one
// already quoted), Add to Cart moving it into the quotation and out of the recommendations with the total updating, the final offer screen,
// a negotiation carrying the chosen services and the expected price, the mobile cart bar, and nothing scrolling sideways at 390 px. The
// database decides which services are new and prices the chosen ones again (supabase/tests/quotation_proposals_test.sql).
// The motion: the opening (once per tab, lifted by a tap, absent with reduced motion), the industry scene drawn behind the hero, the
// confirmation and the cart count when a service is added, the offer that opens wrapped and shows its figures and a live countdown only
// after "Reveal Your Offer", and the page working in full with reduced motion.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the proposal website browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const built = await build({ entryPoints: ['supabase/tests/ui/proposal_site_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error', define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' } });
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(built.outputFiles[0].text); }
  if (req.url === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  if (/^\/logos\/clients\/[a-z-]+\.png$/.test(req.url) && existsSync(`public${req.url}`)) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(readFileSync(`public${req.url}`)); }
  if (/^\/proposal-themes\/[a-z0-9-]+\.webp$/.test(req.url) && existsSync(`public${req.url}`)) { res.writeHead(200, { 'Content-Type': 'image/webp' }); return res.end(readFileSync(`public${req.url}`)); }
  if (req.url.startsWith('/logos/') || req.url === '/amuwa-logo.png') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, r));
const base = `http://127.0.0.1:${srv.address().port}`;

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error(`FAILED: ${label}`, extra ?? ''); process.exit(1); } passed++; console.log(`ok - ${label}`); };

const snapshot = (over = {}) => ({
  version: 1, quotationNo: 'QT-2026-00099', revision: 1, quotationDate: '2026-12-19',
  business: { name: 'Ruby Jewellers', contactName: 'Ravi', category: 'Jewellery', city: 'Pune' },
  theme: { preset: 'jewellery', primary: '#4A2C17', accent: '#B8892B', background: '#FBF6EC', surface: '#FFFDF8', text: '#2A1A10', muted: '#6B5848', font: 'serif' },
  insights: { overview: 'A family jeweller with a loyal local following.', strengths: ['Rated 4.6 on Google from 120 reviews'], opportunities: ['No online booking'], competitors: ['Gold Palace: 4.2 on Google'], recommendations: ['WhatsApp API Panel: No WhatsApp button. Customers can message in one tap.'] },
  solutions: [{ name: 'WhatsApp API Panel', plan: 'Monthly', category: 'CHANNEL', benefit: null }],
  investment: { lines: [{ name: 'WhatsApp API Panel', plan: 'Monthly', quantity: 1, unitPrice: 2000, discountPct: 0, discount: 0, gst: 360, total: 2360, messageType: null }], subtotal: 2000, discountTotal: 0, taxTotal: 360, total: 2360, gstApplicable: true },
  offers: [
    { key: 1, challenge: 'Missed customer enquiries', benefit: 'Replies to every enquiry at once', service: 'WhatsApp Chatbot', included: false, plan: 'Monthly', description: null, price: 1000, gstRate: 18 },
    { key: 2, challenge: 'Customers cannot message you on WhatsApp', benefit: 'Customers can message in one tap', service: 'WhatsApp API Panel', included: true, plan: 'Monthly', description: null, price: null, gstRate: null },
    { key: 3, challenge: '', benefit: 'Simplify campaign template setup', service: 'Template Approval', included: false, plan: 'Monthly', description: null, price: 1000, gstRate: 18 }
  ],
  validUntil: '2027-01-03', expiresAt: '2027-01-03T18:30:00Z', paymentTerms: null, timeline: null, associate: { name: 'Asha Patil', phone: '9820011111', email: null },
  expired: false, response: 'NONE', respondedAt: null, ...over
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  const answers = [];
  await page.route('**/api/v1/public/proposals/**', route => {
    const req = route.request(); const tok = new URL(req.url()).pathname.split('/')[5];
    const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
    if (req.method() === 'POST') { answers.push(req.postDataJSON()); return ok({ response: req.postDataJSON().kind, version: 1, respondedAt: '2026-12-19T10:00:00Z' }); }
    return ok(tok === 'E'.repeat(40) ? snapshot({ insights: {}, offers: [] }) : snapshot());
  });
  await page.goto(`${base}/?t=${'T'.repeat(40)}`);
  await page.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  const heads = await page.locator('h1, section h2').allInnerTexts();
  const want = ['Ruby Jewellers', "You're in the right place", 'Your Business at a Glance', 'Final Quotation', 'Your smarter business starts here'];
  check(want.map(w => heads.findIndex(h => h.includes(w))).every((x, i, a) => x >= 0 && (i === 0 || x > a[i - 1])), 'the parts come in the approved order: introduction, business analysis, your package, final offer', heads);
  const inAnalysis = await page.locator('#research').evaluate(r => !!r.querySelector('#solutions'));
  const inPackage = await page.locator('#pricing').evaluate(r => !!r.querySelector('#brands'));
  check(inAnalysis && inPackage, 'challenges and solutions sit in the business analysis; the brands in the package');
  const brands = await page.locator('#brands [data-brand]').evaluateAll(els => Promise.all(els.map(async e => { const i = e.querySelector('img'); await i.decode().catch(() => {}); const r = i.getBoundingClientRect(); return { name: e.innerText.trim(), drawn: i.naturalWidth > 0, ratio: Math.abs(r.width / r.height / (i.naturalWidth / i.naturalHeight) - 1) < 0.02 }; })));
  check(brands.map(b => b.name).join('|') === "Tanishq|Reliance Trends|Malabar Gold & Diamonds|PNG Jewellers|Bharati Vidyapeeth|Lodha|J.K. Shah Classes|Kolte-Patil Developers|Raymond" && brands.every(b => b.drawn && b.ratio), 'the nine client brands show with their names and logos, undistorted', brands);
  check(await page.getByText('Trusted by Leading Brands').count() === 1 && await page.getByText(/Part of the Amuwa group/i).count() === 0 && await page.locator('#brands img:not([src^="/logos/clients/"])').count() === 0, 'one brands section, with none of the Amuwa group\'s own logos');
  check(await page.getByText('Rated 4.6 on Google from 120 reviews').isVisible() && await page.getByText('Gold Palace').first().isVisible(), 'the research shows strengths and competitors');
  const recs = page.getByTestId('recommendations');
  check(await recs.locator('[title="Missed customer enquiries"]').isVisible() && await recs.getByText('WhatsApp Chatbot').isVisible()
        && await recs.getByText('Customers cannot message you on WhatsApp').count() === 0 && await recs.getByText('WhatsApp API Panel').count() === 0,
    'Problem -> Solution: an identified problem with a NEW service; the quoted WhatsApp API Panel is never recommended (even an old "included" offer)');
  check(await recs.getByText('Template Approval').isVisible() && await recs.getByTestId('hook').nth(1).getAttribute('title') === null, 'a catalogue service without a research problem is recommended, with no problem claimed for it');
  const hooks = (await recs.getByTestId('hook').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').trim());
  check(new Set(hooks).size === hooks.length && hooks.every(h => h.split(' ').length >= 5 && h.split(' ').length <= 12), 'each recommendation opens with its own line of 5 to 12 words', hooks);
  const points = await page.locator('#research .pp-pt:is(li) > span').allInnerTexts();
  check(points.length > 0 && points.every(x => x.split(/\s+/).length <= 13) && await page.locator('#research').getByText("What's Working").isVisible() && await page.locator('#research').getByText('Room to Grow').isVisible(), 'the business at a glance is short points only', points);
  const total = () => page.getByTestId('quote-total').innerText();
  // the total rolls to its new value; its text is the real amount at once
  const totalBecomes = async x => { for (let i = 0; i < 40 && !(await total()).includes(x); i++) await page.waitForTimeout(50); return (await total()).includes(x); };
  check((await total()).includes('2,360'), 'the total starts at the Business Associate\'s quotation');
  await page.getByRole('button', { name: 'Add to Cart: WhatsApp Chatbot' }).click();
  // the confirmation leaves after 2.6 s: read it as soon as it is there
  const confirmed = await page.getByTestId('cart-toast').innerText();
  check(await totalBecomes('3,540') && await recs.getByText('WhatsApp Chatbot').count() === 0 && await page.getByTestId('quote-cart').getByText('WhatsApp Chatbot').isVisible(),
    '+ Add to Cart: the chatbot (₹1,000 + GST) moves into the quotation, leaves the recommendations, and the total becomes ₹3,540');
  check(confirmed.includes('WhatsApp Chatbot added to your quotation') && (await page.getByTestId('cart-dock').innerText()).includes('1 added'),
    'adding a service is confirmed in words and the cart dock counts it (the dock is there on a wide screen too)');
  check(await page.locator('header [data-testid="pp-backdrop"][data-trade="jewellery"]').count() === 1 && await page.locator('header canvas').count() === 0, 'a jeweller sees pearls and diamonds behind the name, not the drawn scene');
  await page.getByRole('button', { name: 'Remove WhatsApp Chatbot' }).click();
  check(await totalBecomes('2,360') && await recs.getByText('WhatsApp Chatbot').isVisible() && await page.getByTestId('quote-cart').getByText('WhatsApp Chatbot').count() === 0, 'removing it from the quotation puts it back among the recommendations');
  await page.getByRole('button', { name: 'Add to Cart: WhatsApp Chatbot' }).click();
  check(await totalBecomes('3,540'), 'adding it again updates the total once more');
  check(await page.getByRole('button', { name: /View Your Offer/ }).count() >= 1 && await page.getByRole('button', { name: /final offer/i }).count() === 0, '"View Your Offer" replaces "View final offer"');
  check(await page.getByRole('link', { name: 'WhatsApp' }).isVisible() && await page.getByRole('link', { name: 'Call' }).isVisible(), 'the associate can be reached on WhatsApp and by phone when a number exists');
  const cardWords = (await recs.locator('li').first().innerText()).replace(await recs.getByTestId('hook').first().innerText(), '').replace(/\s+/g, ' ').trim();
  check(cardWords === 'Template Approval ₹1,000 + GST, monthly Add to Cart', 'a recommendation shows its line, the service, the price and Add to Cart, nothing else', cardWords);
  check(await page.getByTestId('quote-cart').getByText('Template Approval').count() === 0, 'a recommendation not added is not in the quotation');
  const line = (await page.getByTestId('quote-cart').locator('li').first().innerText()).replace(/\s+/g, ' ').trim();
  check(line === 'WhatsApp API Panel Monthly · Qty 1 ₹2,000.00' && await page.getByRole('button', { name: 'Remove WhatsApp API Panel' }).count() === 0, 'a quotation line: service, billing period, quantity and price; the Business Associate\'s own line cannot be removed', line);
  check(await page.locator('#pricing > div > div:first-child').innerText() === 'Final Quotation' && await page.locator('#answer').getByText('₹').count() === 0, 'the quotation has only its heading, and its amount is not repeated below it');
  await page.getByRole('button', { name: 'Add to Cart: Template Approval' }).click();
  check(await totalBecomes('4,720') && (await page.getByTestId('quote-pretax').innerText()).includes('4,000'), '+ adds the service: the total and the amount before GST update');
  check(await page.getByText(/Every recommended service is in your quotation now/).isVisible(), 'with everything added, the recommendations say so');
  await page.getByRole('button', { name: 'Remove Template Approval' }).click();
  check(await totalBecomes('3,540'), 'removing it brings the total back');
  check(await page.locator('input').evaluateAll(els => els.filter(e => e.type !== 'hidden' && !e.className.includes('hidden')).length) === 0, 'the client cannot type a price into the quotation');
  await page.getByRole('button', { name: /View Your Offer/ }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Your offer' });
  check(await dlg.getByText('WhatsApp Chatbot').isVisible() && (await dlg.innerText()).includes('3,540') && (await dlg.innerText()).includes('3 January 2027'), 'the final offer lists the chosen services, the total and the validity');
  const bd = await dlg.getByTestId('offer-breakdown').innerText();
  check(/Original quotation value\s*₹2,000/.test(bd) && /Additional services \(1\)\s*\+ ₹1,000/.test(bd) && !/discount/i.test(bd) && await dlg.getByRole('button', { name: 'Accept & Proceed to Payment' }).isVisible(),
    'the offer screen: original value, additional charges, no discount unless approved, and Accept & Proceed to Payment', bd);
  check(!/%\s*off|countdown|hurry|limited time/i.test(await dlg.innerText()), 'no invented discount, deadline or countdown');
  await dlg.getByRole('button', { name: 'Negotiate' }).click();
  await page.getByLabel(/price you expect/).fill('4000');
  await page.getByRole('button', { name: 'Submit negotiation request' }).click();
  check(await page.getByText(/Your price is already ₹3,540/).isVisible() && answers.length === 0, 'an expected price that is not lower is questioned before anything is sent');
  await page.getByLabel(/price you expect/).fill('3000');
  await page.getByLabel(/What would you like changed/).fill('Please include setup');
  await page.getByRole('button', { name: 'Submit negotiation request' }).click();
  await page.getByText('Negotiation request submitted successfully! Your Business Associate will review your request and get back to you shortly.').waitFor();
  const a = answers[0] ?? {};
  check(a.kind === 'CHANGES_REQUESTED' && JSON.stringify(a.addons) === '[1]' && a.expectedPrice === 3000 && a.note === 'Please include setup' && !('price' in a) && !('total' in a), 'the negotiation sends the chosen service keys and the expected price, never a price or total', a);
  check(errors.length === 0, 'no page errors', errors);
  await page.close();

  // 20270604000300: the Business Associate's offer, live until its deadline, on the eligible lines and added services only; the server computes it again
  const until = new Date(Date.now() + 2 * 86400000).toISOString();
  const op = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const offerAnswers = [];
  const withOffer = over => snapshot({ offer: { pct: 10, until, lines: [true] }, offers: snapshot().offers.map(o => ({ ...o, offerEligible: o.key === 1 })), ...over });
  await op.route('**/api/v1/public/proposals/**', route => {
    const req = route.request();
    if (req.method() === 'POST') { offerAnswers.push(req.postDataJSON()); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { response: 'ACCEPTED', version: 1, respondedAt: '2026-12-22T10:00:00Z' } }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) });
  });
  await op.goto(`${base}/?t=${'F'.repeat(40)}`);
  await op.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  await op.getByRole('button', { name: 'Add to Cart: WhatsApp Chatbot' }).click();
  await op.getByRole('button', { name: /View Your Offer/ }).first().click();
  const wrapped = op.getByRole('dialog', { name: 'Your personalised offer awaits' });
  await wrapped.waitFor();
  const wrappedText = await wrapped.innerText();
  check(await wrapped.getByRole('button', { name: 'Reveal Your Offer' }).isVisible() && /Offer ends \d+ \w+ at /.test(wrappedText) && !/₹|%/.test(wrappedText),
    'View Your Offer opens the offer wrapped: only its real deadline, no figure before it is opened', wrappedText);
  await wrapped.getByRole('button', { name: 'Reveal Your Offer' }).click();
  const od = op.getByRole('dialog', { name: 'Unlock 10% Savings' });
  await od.waitFor();
  // the amount runs from the quotation down to what is payable, and the saving up from nothing
  await op.waitForFunction(() => document.querySelector('[data-testid="offer-payable"]')?.textContent?.includes('3,186') && document.querySelector('[data-testid="offer-saving"]')?.textContent?.includes('354.00'), null, { timeout: 6000 }).catch(() => {});
  const odText = await od.innerText();
  check(/Original quotation\s*₹3,540/.test(odText) && /Special discount \(10%\) incl\. GST\s*− ₹354/.test(odText) && (await od.getByTestId('offer-payable').innerText()).includes('3,186') && (await od.getByTestId('offer-saving').innerText()).includes('354'),
    'opened, the offer shows the real figures: original ₹3,540, 10% off saves ₹354 (₹300 + GST), payable ₹3,186', odText);
  const timer = od.getByRole('timer');
  const seconds = () => timer.evaluate(e => Number(e.lastElementChild.firstElementChild.textContent));
  const s0 = await seconds();
  // wait for the figure to move (however busy the machine is), then for the next move: each step is one second down
  await op.waitForFunction(v => Number(document.querySelector('[role="timer"]').lastElementChild.firstElementChild.textContent) !== v, s0, { timeout: 10000 });
  const s1 = await seconds();
  await op.waitForFunction(v => Number(document.querySelector('[role="timer"]').lastElementChild.firstElementChild.textContent) !== v, s1, { timeout: 10000 });
  const s2 = await seconds();
  const down = (a, b) => (a - b + 60) % 60;
  check(/Accept on or before \d+/.test(odText) && /^\d+ days \d+ hours \d+ minutes left$/.test(await timer.getAttribute('aria-label')) && down(s0, s1) >= 1 && down(s1, s2) === 1,
    'the popup shows the real deadline and counts the time left down, one second at a time', { s0, s1, s2 });
  check(!(await od.getByText('WhatsApp Chatbot').isVisible()), 'with an offer the price breakdown starts folded, so the figures and the buttons fit a phone');
  await od.getByText(/Price breakdown · 2 services/).click();
  check(await od.getByText('WhatsApp Chatbot').isVisible() && /Quoted services\s*₹2,000/.test(await od.getByTestId('offer-breakdown').innerText()), 'the price breakdown opens to the services and their amounts');
  check(await od.getByRole('button', { name: 'Negotiate Offer' }).isVisible(), 'the popup offers Accept Offer and Negotiate Offer');
  await od.getByRole('button', { name: 'Accept Offer' }).click();
  await op.getByRole('button', { name: 'Confirm acceptance' }).click();
  await op.getByText(/You accepted this proposal/).waitFor();
  check(await op.getByTestId('accepted').isVisible() && await op.getByTestId('cart-dock').count() === 0, 'accepted: the confirmation replaces the form and the cart dock leaves');
  const oa = offerAnswers[0] ?? {};
  check(oa.kind === 'ACCEPTED' && JSON.stringify(oa.addons) === '[1]' && !('discount' in oa) && !('total' in oa) && !('payable' in oa), 'accepting sends only the chosen keys: the server applies the offer', oa);
  await op.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer({ offer: { pct: 10, until: '2026-01-01T00:00:00Z', lines: [true] } }) }) }));
  await op.goto(`${base}/?t=${'G'.repeat(40)}`);
  await op.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  await op.getByRole('button', { name: /View Your Offer/ }).first().click();
  check(await op.getByRole('dialog', { name: 'Your offer' }).isVisible() && await op.getByText(/% off/).count() === 0 && await op.getByRole('button', { name: 'Reveal Your Offer' }).count() === 0 && await op.getByRole('timer').count() === 0,
    'after its deadline no offer is shown: nothing wrapped, no countdown');
  await op.close();

  // 20270607000200: a negotiation. The request is confirmed only when the server saved it; the counteroffer replaces the price on the same link; messages; accept
  const nego = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const nposts = []; let fail = true; let state = {};
  const msg = (seq, side, kind, amount, body) => ({ seq, side, kind, amount, body, version: 1, at: '2026-12-23T06:00:00Z', author: side === 'ASSOCIATE' ? 'Asha Patil' : null });
  await nego.route('**/api/v1/public/proposals/**', route => {
    const req = route.request(); const send = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'GET') return send(200, { success: true, data: snapshot(state) });
    const b = req.postDataJSON(); nposts.push([req.url().split('/').pop(), b]);
    if (fail) return send(500, { success: false, error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
    if (req.url().endsWith('/message')) return send(200, { success: true, data: { ...state.negotiation, messages: [...state.negotiation.messages, msg(9, 'CLIENT', 'MESSAGE', null, b.message)] } });
    return send(200, { success: true, data: { response: b.kind, version: b.version, respondedAt: '2026-12-23T06:00:00Z', negotiation: { status: 'NEW_REQUEST', closed: false, expectedAmount: 2000, agreedAmount: null, messages: [msg(1, 'CLIENT', 'REQUEST', 2000, null)] } } });
  });
  await nego.goto(`${base}/?t=${'N'.repeat(40)}`);
  await nego.getByRole('button', { name: 'Negotiate quotation' }).click();
  await nego.getByLabel(/price you expect/).fill('2000');
  await nego.getByRole('button', { name: 'Submit negotiation request' }).click();
  await nego.getByRole('alert').waitFor();
  check(await nego.getByText(/submitted successfully/).count() === 0 && await nego.getByLabel(/price you expect/).inputValue() === '2000', 'a request the server did not save is never called submitted, and what was typed stays');
  fail = false;
  await nego.getByRole('button', { name: 'Submit negotiation request' }).click();
  await nego.getByText(/Negotiation request submitted successfully!/).waitFor();
  check(nposts[1][1].expectedPrice === 2000 && !('note' in nposts[1][1]) && await nego.getByTestId('conversation').getByText('Requested a new price: ₹2,000.00').isVisible(), 'a price alone is enough; it opens the conversation', nposts[1]);
  state = { version: 2, negotiated: { total: 2124, was: 2360, saving: 236, taxable: 1800, tax: 324, kind: 'COUNTER', addons: [] },
    negotiation: { status: 'COUNTER_SENT', closed: false, expectedAmount: 2000, agreedAmount: 2124, messages: [msg(1, 'CLIENT', 'REQUEST', 2000, null), msg(2, 'ASSOCIATE', 'COUNTER', 2124, 'Our best for the monthly plan')] } };
  await nego.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await nego.getByText('Our best for the monthly plan').waitFor();
  await nego.waitForFunction(() => document.querySelector('[data-testid="quote-total"]')?.textContent?.includes('2,124'), null, { timeout: 5000 });
  check((await nego.getByTestId('quote-summary').innerText()).includes('236') && (await nego.getByTestId('cart-dock').innerText()).includes('negotiated'), 'back on the page, the counteroffer is the new price: ₹2,124, with what it saves');
  await nego.getByLabel(/Write to Asha Patil/).fill('Is setup included?');
  await nego.getByRole('button', { name: 'Send message' }).click();
  await nego.getByTestId('conversation').getByText('Is setup included?').waitFor();
  check(!(await nego.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'the client writes back; nothing scrolls sideways at 390 px');
  if (process.env.SHOT_DIR) await nego.locator('#answer').screenshot({ path: path.join(process.env.SHOT_DIR, 'client-conversation.png') });
  await nego.getByRole('button', { name: 'View Your Offer', exact: true }).last().click();
  check(/Negotiated discount incl\. GST\s*− ₹236/.test(await nego.getByRole('dialog', { name: 'Your negotiated price' }).innerText()), 'the pop-up shows the negotiated price, not a percentage offer');
  await nego.getByRole('button', { name: 'Accept & Proceed to Payment' }).last().click();
  await nego.getByRole('button', { name: 'Confirm acceptance' }).click();
  await nego.getByText(/You accepted this proposal/).waitFor();
  check(nposts.at(-1)[1].version === 2 && nposts.at(-1)[1].kind === 'ACCEPTED' && !('total' in nposts.at(-1)[1]), 'accepting answers the version of the counteroffer and sends no amount', nposts.at(-1));
  await nego.close();

  // nothing stands in front of the quotation: the title's reveal happens in the hero itself, with the page usable from the first moment
  const first = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await first.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) }));
  await first.goto(`${base}/?t=${'I'.repeat(40)}`);
  await first.locator('h1').waitFor();
  const atOnce = await first.evaluate(() => {
    const at = e => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); };
    const dock = [...document.querySelectorAll('[data-testid="cart-dock"] button')].pop();
    return { dock: dock.contains(at(dock)), headings: document.querySelectorAll('h1').length, name: document.querySelector('h1 .sr-only').textContent, letters: document.querySelectorAll('h1 [aria-hidden="true"] .pp-cine-ch').length };
  });
  check(atOnce.dock && atOnce.headings === 1 && atOnce.name === 'Ruby Jewellers' && atOnce.letters === 13,
    'the page is in use as soon as it is there: no opening screen over it, the name revealed letter by letter in the hero and read plainly', atOnce);
  check(await first.getByTestId('pp-ambient').evaluate(e => getComputedStyle(e).position === 'fixed' && getComputedStyle(e).pointerEvents === 'none' && e.getAttribute('aria-hidden') === 'true' && Number(getComputedStyle(e).zIndex) < 0)
        && !(await first.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'the living background stays behind the page, takes no touch and adds no sideways scroll');
  await first.close();
  // reduced motion: the scene still drawn (one picture), the offer opened without waiting, everything usable
  const calm = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const still = await calm.newPage();
  await still.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) }));
  await still.goto(`${base}/?t=${'M'.repeat(40)}`);
  await still.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await still.getByText('Rated 4.6 on Google from 120 reviews').evaluate(e => getComputedStyle(e.closest('.pp-rv')).opacity === '1')
        && await still.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length) === 0,
    'reduced motion: nothing waits to be animated in and nothing keeps moving');
  await still.getByRole('button', { name: 'Add to Cart: WhatsApp Chatbot' }).click();
  await still.getByRole('button', { name: 'View Your Offer', exact: true }).last().click();
  await still.getByRole('button', { name: 'Reveal Your Offer' }).click();
  check((await still.getByTestId('offer-payable').innerText()).includes('3,186') && await still.getByRole('button', { name: 'Accept Offer' }).isVisible(), 'reduced motion: the offer opens straight to its figures');
  await calm.close();
  // the Business Associate's preview inside the CRM (a scrolling box): the scene, but nothing fixed to the screen
  const pre = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await pre.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) }));
  await pre.goto(`${base}/?t=${'V'.repeat(40)}&preview=1`);
  await pre.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await pre.getByTestId('cart-dock').count() === 0 && await pre.getByTestId('pp-backdrop').count() === 1
        && await pre.evaluate(() => [...document.querySelectorAll('.pp-root *')].filter(e => getComputedStyle(e).position === 'fixed').length) === 0,
    'the preview has the scene but no cart dock or other layer fixed to the screen');
  await pre.close();

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot() }) }));
  await phone.goto(`${base}/?t=${'T'.repeat(40)}#solutions`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  await phone.waitForTimeout(300);
  check(Math.abs(await phone.evaluate(() => document.getElementById('solutions').getBoundingClientRect().top)) < 40, 'a #solutions link scrolls to the section once the content has loaded');
  check(!(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'nothing scrolls sideways at 390 px');
  check(await phone.locator('#brands [data-brand]').evaluateAll(els => els.length === 9 && els.every(e => e.scrollWidth <= e.clientWidth && e.lastElementChild.scrollWidth <= e.lastElementChild.clientWidth)), 'every brand name fits inside its card on a phone');
  check(await phone.getByRole('button', { name: 'View Your Offer', exact: true }).last().isVisible(), 'a compact cart bar stays at the bottom on a phone');
  const compact = await phone.evaluate(() => ({ add: document.querySelector('[aria-label="Add to Cart: WhatsApp Chatbot"]')?.innerText.trim(), cards: [...document.querySelectorAll('#research .pp-card .pp-card')].filter(e => getComputedStyle(e).borderTopWidth !== '0px').length,
    tagline: !!document.querySelector('#amuwa p')?.offsetParent, name: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize) }));
  check(compact.add === 'Add' && compact.cards >= 2 && !compact.tagline && compact.name >= 22 && compact.name <= 26, 'on a phone: a short "+ Add", each research group in its own card, no tagline, a 22-26 px name', compact);
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ insights: {}, offers: [] }) }) }));
  await phone.goto(`${base}/?t=${'E'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await phone.getByText(/being prepared/).isVisible() && await phone.getByRole('button', { name: /^Add to Cart/ }).count() === 0, 'no research: a short message, nothing invented and nothing to add');
  check(await phone.getByTestId('recommendations').count() === 0, 'without offers nothing is recommended, and the quotation\'s own services are never shown as recommendations');
  // research the Business Associate approved no written insights for: the challenges the saved research found still show (never "being prepared")
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ insights: {} }) }) }));
  await phone.goto(`${base}/?t=${'R'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await phone.getByText(/being prepared/).count() === 0 && await phone.locator('#research').getByText('Missed customer enquiries').first().isVisible(), 'saved research without written insights: its challenges appear in the business analysis');
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ insights: { overview: 'A family jeweller in Pune.' }, offers: [] }) }) }));
  await phone.goto(`${base}/?t=${'O'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await phone.getByText(/being prepared/).count() === 0 && await phone.getByText(/A family jeweller in Pune/).first().isVisible(), 'a research overview alone is shown, not "being prepared"');
  // 20270602000100: the four states, never "Your quotation already covers what we found"
  check(await phone.getByText(/We found no additional services you need/).isVisible() && await phone.getByText(/already covers/).count() === 0, 'research with nothing new to add says so plainly');
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ insights: {}, offers: [] }) }) }));
  await phone.goto(`${base}/?t=${'N'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await phone.getByText(/research is not completed yet/).isVisible(), 'no research: the recommendations say the research is not completed');
  const posted = [];
  const unpricedOffers = [
    { key: 1, challenge: 'Customers who search for you find no page of your own', benefit: 'A place to see services and send an inquiry', service: 'AI Website', included: false, plan: null, description: null, price: null, gstRate: 18, status: 'REQUEST_PRICE' },
    { key: 2, challenge: 'A problem Amuwa has no product for', benefit: null, service: 'Not sold by Amuwa', included: false, plan: null, description: null, price: null, gstRate: 18, status: 'NO_PRODUCT' }
  ];
  await phone.route('**/api/v1/public/proposals/**', route => {
    const req = route.request();
    if (req.method() === 'POST') { posted.push(req.postDataJSON()); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { response: 'CHANGES_REQUESTED', version: 1, respondedAt: '2026-12-19T10:00:00Z' } }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ offers: unpricedOffers }) }) });
  });
  await phone.goto(`${base}/?t=${'U'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  const urecs = phone.getByTestId('recommendations');
  check(await urecs.locator('[title="Customers who search for you find no page of your own"]').isVisible() && await urecs.getByText('₹').count() === 0
    && await urecs.getByRole('button', { name: 'Request price for AI Website' }).isVisible() && await urecs.getByRole('button', { name: /^Add to Cart/ }).count() === 0,
    'a research problem whose service has no price is shown with Request Price, never hidden and never addable');
  check(await urecs.getByText('A problem Amuwa has no product for').isVisible() && await urecs.getByText(/will advise you/).isVisible(), 'a problem with no Amuwa product is still shown');
  await urecs.getByRole('button', { name: 'Request price for AI Website' }).click();
  check((await phone.locator('textarea').inputValue()).includes('Please share the price for AI Website.'), 'Request Price opens the message to the Business Associate with the service named');
  await phone.getByRole('button', { name: 'Submit negotiation request' }).click();
  await phone.waitForTimeout(300);
  check(posted.length === 1 && posted[0].kind === 'CHANGES_REQUESTED' && posted[0].note.includes('AI Website') && (posted[0].addons ?? []).length === 0, 'the price request reaches the Business Associate as a request, with nothing added', posted);
  // the Business Associate's selling price: the same service is added to the cart and the total updates
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ offers: [{ ...unpricedOffers[0], price: 15000, status: 'PRICED' }] }) }) }));
  await phone.goto(`${base}/?t=${'P'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  await phone.getByRole('button', { name: 'Add to Cart: AI Website' }).click();
  await phone.waitForFunction(() => document.querySelector('[data-testid="quote-total"]')?.textContent?.includes('20,060'), null, { timeout: 4000 }).catch(() => {});
  check(await phone.getByTestId('quote-cart').getByText('AI Website').isVisible() && (await phone.getByTestId('quote-total').innerText()).includes('20,060'),
    'a service priced by the Business Associate is added to the quotation and the total updates (₹2,360 + ₹15,000 + GST)');
  await phone.close();

  // the offer pop-up on the smallest phone: wrapped and opened, all of it on the screen
  const tiny = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await tiny.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) }));
  await tiny.goto(`${base}/?t=${'Y'.repeat(40)}`);
  await tiny.getByRole('button', { name: /View Your Offer/ }).last().click();
  const reach = () => tiny.evaluate(() => { const s = document.querySelector('.pp-sheet'), b = [...s.querySelectorAll('button')].map(x => x.getBoundingClientRect()); return { sideways: s.scrollWidth - s.clientWidth, hidden: s.scrollHeight - s.clientHeight, buttons: b.every(r => r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth) }; });
  await tiny.waitForTimeout(700); const gift = await reach();
  await tiny.getByRole('button', { name: 'Reveal Your Offer' }).click(); await tiny.getByTestId('offer-payable').waitFor(); await tiny.waitForTimeout(900); const opened = await reach();
  check([gift, opened].every(x => x.sideways <= 0 && x.buttons) && gift.hidden <= 1, 'the offer pop-up fits the smallest phone, wrapped and opened, with every button in reach', { gift, opened });
  await tiny.close();

  // the page stays compact: type sizes, the hero's height, nothing under anything else and nothing sideways, at each width a client may use
  await Promise.all([[320, 640, 230], [375, 812, 230], [390, 844, 210], [430, 932, 210], [768, 1024, 260], [1280, 900, 260]].map(async ([w, h, heroMax]) => {
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    await p.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true,
      data: snapshot({ business: { name: 'Shree Laxmi Narayan Jewellers & Diamond House', contactName: 'Ravi', category: 'Jewellery', city: 'Pune' }, associate: { name: 'Asha Patil', phone: '9820011111', email: 'a@example.com' },
        offer: { pct: 8, until: new Date(Date.now() + 2 * 864e5).toISOString(), lines: [true] } }) }) }));
    await p.goto(`${base}/?t=${'W'.repeat(40)}`);
    await p.getByRole('heading', { level: 1 }).waitFor();
    await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise(r => setTimeout(r, 40)); } });
    await p.waitForTimeout(900);
    const m = await p.evaluate(() => {
      const px = el => parseFloat(getComputedStyle(el).fontSize);
      const box = el => el.getBoundingClientRect();
      const over = [...document.querySelectorAll('main button, main a, [data-testid="cart-dock"] button')].filter(b => b.offsetParent && [...b.parentElement.children].some(x => {
        if (x === b || getComputedStyle(x).position === 'absolute' || x.getAttribute('aria-hidden')) return false;
        const range = document.createRange(); range.selectNodeContents(x); const a = range.getBoundingClientRect(), c = box(b);
        return a.width > 0 && a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1; })).map(b => b.textContent);
      const small = [...document.querySelectorAll('main button, main a, [data-testid="cart-dock"] button')].filter(b => b.offsetParent && box(b).height < 43.5).map(b => b.textContent);
      return { above: box(document.getElementById('pricing')).top + scrollY, words: [...document.querySelectorAll('header, #amuwa, #research')].map(e => e.innerText).join(' ').split(/\s+/).length,
        h1: px(document.querySelector('h1')), h2: [...document.querySelectorAll('h2')].map(px), amuwa: px(document.querySelector('#amuwa h2 > :last-child')), hero: box(document.querySelector('header')).height,
        heroText: [...document.querySelectorAll('header p, header h1 .sr-only')].map(x => x.textContent).join('|'), heroLinks: document.querySelectorAll('header a, header button').length,
        valid: /valid until 3 January 2027/i.test(document.querySelector('#pricing').textContent),
        names: [...document.querySelectorAll('main h1, header h1, header p')].filter(x => x.textContent.includes('Diamond House')).length,
        page: document.documentElement.scrollWidth > innerWidth + 1, side: [...document.querySelectorAll('#amuwa li, #solutions li, #pricing li:not(#brands *), #answer a, [data-testid="cart-dock"] *')].filter(x => box(x).right > innerWidth + 1).map(x => x.textContent.slice(0, 40)), over, small, last: box(document.querySelector('footer')).bottom <= box(document.querySelector('[data-testid="cart-dock"]')).top + 1 };
    });
    check(m.h1 >= 22 && m.h1 <= (w < 640 ? 26 : 34) && m.h2.every(x => x <= (w < 640 ? 22 : 24)) && m.amuwa <= (w < 640 ? 26 : 36), `the headings keep the compact type scale at ${w} px`, m);
    check(m.heroText === 'QT-2026-00099|Shree Laxmi Narayan Jewellers & Diamond House|Pune · Jewellery' && m.heroLinks === 0 && m.valid,
      `the hero says only who the quotation is for; its validity is in the quotation, at ${w} px`, m.heroText);
    check(m.hero <= heroMax, `the hero stays compact at ${w} px`, m.hero);
    check(!m.page && m.side.length === 0 && m.over.length === 0, `nothing overlaps or scrolls sideways at ${w} px`, m);
    check(m.small.length === 0, `every button is tall enough to touch at ${w} px`, m.small);
    check(m.last, `the bar at the bottom covers nothing at the end of the page at ${w} px`);
    if (w === 390) check(m.above <= 1300 && m.words <= 190, 'on a phone the parts above the quotation stay short', { above: m.above, words: m.words });
    await p.close();
  }));

  // the client's own world: a picture for seven trades, all its files served, the name readable on it; any other trade keeps the drawn scene
  const trades = [['cafe', 'Cafe', 'Brew & Bean', 'restaurant'], ['restaurant', 'Restaurant', 'Spice Route', 'restaurant'], ['education', 'Coaching classes', 'Bright Minds', 'education'], ['jewellery', 'Jewellery', 'Ruby Jewellers', 'jewellery'],
    ['retail', 'Retail store', 'Daily Mart', 'retail'], ['fitness', 'Gym', 'IronPulse', 'fitness'], ['salon', 'Beauty salon', 'Glow Studio', 'salon'], [null, 'Dental clinic', 'Smile Care', 'healthcare']];
  await Promise.all(trades.map(async ([trade, category, name, preset]) => {
    const p = await browser.newPage({ viewport: { width: trade ? 320 : 1280, height: 700 } });
    const bad = []; p.on('response', r => { if (r.url().includes('/proposal-themes/') && r.status() !== 200) bad.push(r.url()); });
    const served = snapshot(); served.theme.preset = preset; served.business = { ...served.business, name, category };
    await p.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: served }) }));
    await p.goto(`${base}/?t=${'G'.repeat(40)}`); await p.getByRole('heading', { name, level: 1 }).waitFor();
    if (!trade) {
      check(await p.getByTestId('pp-backdrop').count() === 0 && await p.getByTestId('pp-emblem').first().isVisible() && await p.locator('header canvas[data-testid="pp-scene"]').evaluate(async c => {
        for (let i = 0; i < 100; i++) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let j = 3; j < d.length; j += 4 * 97) if (d[j]) return true; await new Promise(r => setTimeout(r, 100)); }
        return false;
      }), 'a trade without a picture keeps its drawn scene and emblem');
      return p.close();
    }
    await p.waitForFunction(() => [...document.querySelectorAll('[data-testid="pp-backdrop"] img')].every(i => i.complete), null, { timeout: 15000 });
    const pic = await p.evaluate(() => { const b = document.querySelector('[data-testid="pp-backdrop"]'), im = [...b.querySelectorAll('img')], h = document.querySelector('header').getBoundingClientRect(), f = im[0].getBoundingClientRect(), t = document.querySelector('header h1').getBoundingClientRect();
      return { trade: b.dataset.trade, plate: im[0].getAttribute('src'), drawn: im.every(i => i.naturalWidth > 0), moving: b.getAnimations({ subtree: true }).length, covers: f.left <= 0.5 && f.right >= h.right - 0.5 && f.top <= h.top + 0.5 && f.bottom >= h.bottom - 0.5, name: t.right <= innerWidth * 0.8, side: document.documentElement.scrollWidth > innerWidth }; });
    check(pic.trade === trade && pic.plate === `/proposal-themes/${trade}.webp` && pic.drawn && bad.length === 0 && pic.moving > 0 && pic.covers && pic.name && !pic.side,
      `${category}: its own picture fills the hero, moves gently and leaves the name room on the smallest phone`, { ...pic, bad });
    await p.close();
  }));

  // ---- paying online (20270628000300): Razorpay's window is a stand-in; only the server's answer changes the page
  const PAY = 'P'.repeat(40);
  const payRun = async (width, state0, opts = {}) => {
    const p = await browser.newPage({ viewport: { width, height: 850 } });
    const errs = [], posts = []; p.on('pageerror', e => errs.push(String(e)));
    let state = state0, accepted = opts.accepted ?? true;
    await p.route('https://checkout.razorpay.com/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: `window.Razorpay = function (o) { window.__opts = o; this.open = () => { window.__opened = (window.__opened || 0) + 1; }; this.on = () => {}; };` }));
    await p.route('**/api/v1/public/proposals/**', route => {
      const req = route.request(), at = new URL(req.url()).pathname.split('/').slice(6).join('/');
      const ok = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      if (req.method() === 'POST') posts.push([at, req.postDataJSON?.() ?? null]);
      if (at === '') return ok(snapshot(accepted ? { response: 'ACCEPTED', respondedAt: '2026-12-20T10:00:00Z' } : {}));
      if (at === 'respond') { accepted = true; return ok({ response: 'ACCEPTED', version: 1, respondedAt: '2026-12-20T10:00:00Z' }); }
      if (at === 'payment' && req.method() === 'POST') return opts.refuse ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: opts.refuse } }) })
        : ok({ keyId: 'rzp_test_x', orderId: 'order_TEST000001', amountPaise: 212400, currency: 'INR', quotationNo: 'QT-2026-00099', business: 'Ruby Jewellers', test: true });
      if (at === 'payment/verify') { state = opts.afterVerify ?? PAID; return ok(state); }
      if (at === 'payment/closed') { state = { ...state, last: 'CANCELLED' }; return ok(state); }
      if (at === 'invoice') return ok({ url: `${base}/amuwa-logo.png`, fileName: 'x.pdf' });
      return ok(accepted ? state : { state: 'NOT_ACCEPTED' });
    });
    await p.goto(`${base}/?t=${PAY}`);
    await p.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
    return { p, errs, posts, set: s => { state = s; } };
  };
  const READY = { state: 'READY', amount: 2124, payable: 2124, needs: [], last: null, lastError: null };
  const PAID = { state: 'PAID', amount: 2124, reference: 'pay_TESTGOOD01', method: 'UPI', paidAt: '2026-12-20T10:05:00Z', test: true, invoiceNumber: 'GST/26-27/101', invoiceReady: true };
  const flat = async p => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const snap = async (p, name) => { if (process.env.SHOTS) { await p.waitForTimeout(1300); await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
  {
    const { p, errs, posts } = await payRun(390, { ...READY, needs: ['address', 'state', 'email', 'gstin'] }, { accepted: false });
    check(await p.getByTestId('payment-card').count() === 0 && await p.getByTestId('payment-dock').count() === 0, 'pay: nothing to pay before accepting');
    await p.locator('#answer').getByRole('button', { name: 'Accept & Proceed to Payment' }).click();
    await p.getByRole('button', { name: 'Confirm acceptance' }).click();
    await p.getByTestId('payment-card').waitFor();
    check((await p.getByTestId('pay-amount').innerText()).includes('2,124') && await p.getByTestId('cart-dock').count() === 0, 'pay: accepting shows Pay Now with the final amount');
    await p.getByTestId('payment-dock').getByRole('button', { name: 'Pay Now' }).click();
    check(posts.every(x => x[0] !== 'payment'), 'pay: with invoice details missing, the bar takes the client to them first');
    await p.getByLabel('Business address').fill('14 Station Road, Nagpur, Maharashtra');
    check(await p.getByLabel('State').inputValue() === '27', 'pay: the state is found in the address');
    await p.getByLabel('E-mail for the invoice').fill('meera@example.com');
    await snap(p, 'pay-390-form');
    await p.getByTestId('payment-card').getByRole('button', { name: 'Pay Now' }).click();
    await p.waitForFunction(() => window.__opened === 1);
    const o = await p.evaluate(() => ({ key: window.__opts.key, order: window.__opts.order_id, amount: window.__opts.amount }));
    check(o.key === 'rzp_test_x' && o.order === 'order_TEST000001' && o.amount === 212400, 'pay: Razorpay opens with the server\'s order and amount', o);
    const sent = posts.find(x => x[0] === 'payment')[1];
    check(sent.billing.stateCode === '27' && !('amount' in sent), 'pay: the browser sends the invoice details and never an amount', sent);
    await p.evaluate(() => window.__opts.modal.ondismiss());
    await p.getByText('Payment not completed.').waitFor();
    check(await p.getByTestId('payment-card').getByRole('button', { name: 'Pay Now' }).isEnabled(), 'pay: closing the window leaves Pay Now ready');
    await p.getByTestId('payment-card').getByRole('button', { name: 'Pay Now' }).click();
    await p.waitForFunction(() => window.__opened === 2);
    await p.evaluate(() => window.__opts.handler({ razorpay_order_id: 'order_TEST000001', razorpay_payment_id: 'pay_TESTGOOD01', razorpay_signature: 'a'.repeat(64) }));
    await p.getByTestId('payment-success').waitFor();
    const t = await p.getByTestId('payment-success').innerText();
    check(/Payment successful/.test(t) && /2,124/.test(t) && /pay_TESTGOOD01/.test(t) && /GST\/26-27\/101/.test(t) && await p.getByRole('button', { name: 'Download Invoice' }).isEnabled(), 'pay: success shows the amount, the transaction and Download Invoice', t);
    await snap(p, 'pay-390-success');
    check(await flat(p) && errs.length === 0, 'pay: no sideways scroll and no page errors at 390 px', errs);
    await p.close();
  }
  {
    // the server could not confirm yet: on its way, no second Pay Now, and the page finds out by itself
    const { p, set } = await payRun(1280, READY, { afterVerify: { ...READY, last: 'PENDING' } });
    await snap(p, 'pay-1280-dock');
    await p.getByTestId('payment-dock').getByRole('button', { name: 'Pay Now' }).click();
    await p.waitForFunction(() => window.__opened === 1);
    await p.evaluate(() => window.__opts.handler({ razorpay_order_id: 'order_TEST000001', razorpay_payment_id: 'pay_TESTGOOD01', razorpay_signature: 'a'.repeat(64) }));
    await p.getByText('being confirmed by the bank').waitFor();
    check(await p.getByTestId('payment-card').getByRole('button', { name: 'Pay Now' }).count() === 0, 'pay: while a payment is confirmed it cannot be paid twice');
    set({ ...PAID, invoiceReady: false });
    await p.getByTestId('payment-success').waitFor({ timeout: 9000 });
    check(await p.getByRole('button', { name: 'Preparing your invoice' }).isDisabled(), 'pay: the page turns to paid by itself, the invoice still being made');
    set(PAID);
    await p.getByRole('button', { name: 'Download Invoice' }).waitFor({ timeout: 9000 });
    check(true, 'pay: and offers the invoice when it is ready');
    await snap(p, 'pay-1280-success');
    await p.close();
  }
  {
    const { p } = await payRun(320, { ...READY, last: 'FAILED', lastError: 'Card declined.' }, { refuse: 'This quotation cannot be paid online right now.' });
    await p.getByText('The last payment did not go through: Card declined. You can try again.').waitFor();
    await p.getByTestId('payment-card').getByRole('button', { name: 'Pay Now' }).click();
    await p.getByText('This quotation cannot be paid online right now.').waitFor();
    check(await p.evaluate(() => !window.__opened) && await flat(p), 'pay: a failed payment says why; a refused start opens nothing (320 px)');
    await p.close();
  }
  {
    const { p } = await payRun(390, { state: 'UNAVAILABLE' });
    await p.getByTestId('accepted').waitFor();
    check(await p.getByRole('button', { name: 'Pay Now' }).count() === 0, 'pay: where it is not set up, an accepted proposal reads as before');
    await p.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL PROPOSAL WEBSITE BROWSER TESTS PASSED (${passed}) ===`);
