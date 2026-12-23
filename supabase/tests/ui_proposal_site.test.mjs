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
// the opening plays once per browser tab: these pages have "seen" it, so each check starts on the page itself (the opening is checked on its own below)
const seen = async p => { await p.addInitScript(() => { try { sessionStorage.setItem('pp-intro', '1'); } catch { /* no storage */ } }); return p; };
try {
  const page = await seen(await browser.newPage({ viewport: { width: 1280, height: 900 } }));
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
  const want = ['Ruby Jewellers', "You're in the right place", 'What we found about Ruby Jewellers', 'Your Final Quotation', 'Your smarter business starts here'];
  check(want.map(w => heads.findIndex(h => h.includes(w))).every((x, i, a) => x >= 0 && (i === 0 || x > a[i - 1])), 'the parts come in the approved order: introduction, business analysis, your package, final offer', heads);
  const inAnalysis = await page.locator('#research').evaluate(r => !!r.querySelector('#solutions'));
  const inPackage = await page.locator('#pricing').evaluate(r => !!r.querySelector('#brands'));
  check(inAnalysis && inPackage, 'challenges and solutions sit in the business analysis; the brands in the package');
  const brands = await page.locator('#brands [data-brand]').evaluateAll(els => Promise.all(els.map(async e => { const i = e.querySelector('img'); await i.decode().catch(() => {}); const r = i.getBoundingClientRect(); return { name: e.innerText.trim(), drawn: i.naturalWidth > 0, ratio: Math.abs(r.width / r.height / (i.naturalWidth / i.naturalHeight) - 1) < 0.02 }; })));
  check(brands.map(b => b.name).join('|') === "Tanishq|Reliance Trends|Malabar Gold & Diamonds|PNG Jewellers|Bharati Vidyapeeth|Lodha|J.K. Shah Classes|Kolte-Patil Developers|Raymond" && brands.every(b => b.drawn && b.ratio), 'the nine client brands show with their names and logos, undistorted', brands);
  check(await page.getByText('Trusted by Leading Brands').count() === 1 && await page.getByText(/Part of the Amuwa group/i).count() === 0 && await page.locator('#brands img:not([src^="/logos/clients/"])').count() === 0, 'one brands section, with none of the Amuwa group\'s own logos');
  check(await page.getByText('Rated 4.6 on Google from 120 reviews').isVisible() && await page.getByText('Gold Palace').first().isVisible(), 'the research shows strengths and competitors');
  const recs = page.getByTestId('recommendations');
  check(await recs.getByText('Missed customer enquiries').isVisible() && await recs.getByText('WhatsApp Chatbot').isVisible()
        && await recs.getByText('Customers cannot message you on WhatsApp').count() === 0 && await recs.getByText('WhatsApp API Panel').count() === 0,
    'Problem -> Solution: an identified problem with a NEW service; the quoted WhatsApp API Panel is never recommended (even an old "included" offer)');
  check(await recs.getByText('Template Approval').isVisible() && await recs.getByText('Growth opportunity').isVisible(), 'a catalogue service without a research problem is recommended with its reason, never labelled as a problem');
  const total = () => page.getByTestId('quote-total').innerText();
  // the total counts to its new value in about 600 ms
  const totalBecomes = async x => { for (let i = 0; i < 40 && !(await total()).includes(x); i++) await page.waitForTimeout(50); return (await total()).includes(x); };
  check((await total()).includes('2,360'), 'the total starts at the Business Associate\'s quotation');
  await page.getByRole('button', { name: 'Add WhatsApp Chatbot' }).click();
  // the confirmation leaves after 2.6 s: read it as soon as it is there
  const confirmed = await page.getByTestId('cart-toast').innerText();
  check(await totalBecomes('3,540') && await recs.getByText('WhatsApp Chatbot').count() === 0 && await page.getByTestId('quote-cart').getByText('WhatsApp Chatbot').isVisible(),
    '+ Add to Cart: the chatbot (₹1,000 + GST) moves into the quotation, leaves the recommendations, and the total becomes ₹3,540');
  check(confirmed.includes('WhatsApp Chatbot added to your quotation') && (await page.getByTestId('cart-dock').innerText()).includes('1 added'),
    'adding a service is confirmed in words and the cart dock counts it (the dock is there on a wide screen too)');
  check(await page.locator('header canvas[data-testid="pp-scene"]').evaluate(async c => {
    for (let i = 0; i < 100; i++) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let j = 3; j < d.length; j += 4 * 97) if (d[j]) return true; await new Promise(r => setTimeout(r, 100)); }
    return false;
  }), 'the industry scene is drawn behind the hero');
  await page.getByRole('button', { name: 'Remove WhatsApp Chatbot' }).click();
  check(await totalBecomes('2,360') && await recs.getByText('WhatsApp Chatbot').isVisible() && await page.getByTestId('quote-cart').getByText('WhatsApp Chatbot').count() === 0, 'removing it from the quotation puts it back among the recommendations');
  await page.getByRole('button', { name: 'Add WhatsApp Chatbot' }).click();
  check(await totalBecomes('3,540'), 'adding it again updates the total once more');
  check(await page.getByRole('button', { name: /View Your Offer/ }).count() >= 1 && await page.getByRole('button', { name: /final offer/i }).count() === 0, '"View Your Offer" replaces "View final offer"');
  check(await page.getByRole('link', { name: 'WhatsApp' }).isVisible() && await page.getByRole('link', { name: 'Call' }).isVisible(), 'the associate can be reached on WhatsApp and by phone when a number exists');
  check(await page.getByText(/plus each service you add above/).isVisible(), 'the pricing hint shows when there is something to add');
  check(await page.getByTestId('quote-cart').getByText('Template Approval').count() === 0, 'a recommendation not added is not in the quotation');
  check(await page.getByTestId('quote-cart').getByText('Original quotation item').count() === 1, 'the Business Associate\'s line stays in the quotation as the original quotation item');
  check(await page.getByText('Your personalised quotation').isVisible(), 'the final offer band names the personalised quotation and its amount');
  await page.getByRole('button', { name: 'Add Template Approval' }).click();
  check(await totalBecomes('4,720') && (await page.getByTestId('quote-pretax').innerText()).includes('4,000') && await page.getByTestId('quote-cart').getByText('3 selected services').isVisible(), '+ adds the service: the total, the amount before GST and the count update');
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
  const op = await seen(await browser.newPage({ viewport: { width: 1280, height: 900 } }));
  const offerAnswers = [];
  const withOffer = over => snapshot({ offer: { pct: 10, until, lines: [true] }, offers: snapshot().offers.map(o => ({ ...o, offerEligible: o.key === 1 })), ...over });
  await op.route('**/api/v1/public/proposals/**', route => {
    const req = route.request();
    if (req.method() === 'POST') { offerAnswers.push(req.postDataJSON()); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { response: 'ACCEPTED', version: 1, respondedAt: '2026-12-22T10:00:00Z' } }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) });
  });
  await op.goto(`${base}/?t=${'F'.repeat(40)}`);
  await op.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await op.getByText('10% offer applies').count() === 1, 'the recommendation the offer applies to says so; the others do not');
  await op.getByRole('button', { name: 'Add WhatsApp Chatbot' }).click();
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
  check(/Accept on or before .* to unlock your exclusive offer/.test(odText) && /^\d+ days \d+ hours \d+ minutes left$/.test(await timer.getAttribute('aria-label')) && down(s0, s1) >= 1 && down(s1, s2) === 1,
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

  // 20270606000100: a negotiation. The request is confirmed only when the server saved it; the counteroffer replaces the price on the same link; messages; accept
  const nego = await seen(await browser.newPage({ viewport: { width: 390, height: 844 } }));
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

  // the opening: once per browser tab, over the page (which is already there underneath), lifted by a tap
  const first = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await first.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) }));
  await first.goto(`${base}/?t=${'I'.repeat(40)}`);
  const opening = first.getByTestId('pp-intro');
  await opening.waitFor();
  // it lifts by itself after 2.4 s: read everything about it in one step
  const seenOpening = await opening.evaluate(e => ({ text: e.innerText.replace(/\s+/g, ''), hidden: e.getAttribute('aria-hidden'), headings: document.querySelectorAll('h1').length, over: getComputedStyle(e).position }));
  check(seenOpening.text.includes('RubyJewellers') && seenOpening.text.includes('AmuwaCorporation') && seenOpening.hidden === 'true' && seenOpening.headings === 1 && seenOpening.over === 'fixed',
    'the opening shows Amuwa and the business name over the page, as decoration (the page and its one heading are already there)', seenOpening);
  await opening.click({ timeout: 2000 }).catch(() => { /* already lifting by itself */ });
  await opening.waitFor({ state: 'detached', timeout: 6000 });
  check(await first.getByRole('button', { name: 'View Your Offer', exact: true }).last().isVisible(), 'a tap lifts the opening at once and the page is in use');
  await first.reload();
  await first.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await first.getByTestId('pp-intro').count() === 0, 'the opening plays once per browser tab: a reload goes straight to the page');
  await first.close();
  // reduced motion: no opening, the scene still drawn (one picture), the offer opened without waiting, everything usable
  const calm = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const still = await calm.newPage();
  await still.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) }));
  await still.goto(`${base}/?t=${'M'.repeat(40)}`);
  await still.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await still.getByTestId('pp-intro').count() === 0 && await still.getByText('Rated 4.6 on Google from 120 reviews').evaluate(e => getComputedStyle(e.closest('.pp-rv')).opacity === '1'),
    'reduced motion: no opening, and nothing waits to be animated in');
  await still.getByRole('button', { name: 'Add WhatsApp Chatbot' }).click();
  await still.getByRole('button', { name: 'View Your Offer', exact: true }).last().click();
  await still.getByRole('button', { name: 'Reveal Your Offer' }).click();
  check((await still.getByTestId('offer-payable').innerText()).includes('3,186') && await still.getByRole('button', { name: 'Accept Offer' }).isVisible(), 'reduced motion: the offer opens straight to its figures');
  await calm.close();
  // the Business Associate's preview inside the CRM (a scrolling box): the scene, but nothing fixed to the screen
  const pre = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await pre.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: withOffer() }) }));
  await pre.goto(`${base}/?t=${'V'.repeat(40)}&preview=1`);
  await pre.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await pre.getByTestId('pp-intro').count() === 0 && await pre.getByTestId('cart-dock').count() === 0 && await pre.locator('header canvas').count() === 1
        && await pre.evaluate(() => [...document.querySelectorAll('.pp-root *')].filter(e => getComputedStyle(e).position === 'fixed').length) === 0,
    'the preview has the scene but no opening, cart dock or other layer fixed to the screen');
  await pre.close();

  const phone = await seen(await browser.newPage({ viewport: { width: 390, height: 844 } }));
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot() }) }));
  await phone.goto(`${base}/?t=${'T'.repeat(40)}#solutions`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  await phone.waitForTimeout(300);
  check(Math.abs(await phone.evaluate(() => document.getElementById('solutions').getBoundingClientRect().top)) < 40, 'a #solutions link scrolls to the section once the content has loaded');
  check(!(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'nothing scrolls sideways at 390 px');
  check(await phone.locator('#brands [data-brand]').evaluateAll(els => els.length === 9 && els.every(e => e.scrollWidth <= e.clientWidth && e.lastElementChild.scrollWidth <= e.lastElementChild.clientWidth)), 'every brand name fits inside its card on a phone');
  check(await phone.getByRole('button', { name: 'View Your Offer', exact: true }).last().isVisible(), 'a compact cart bar stays at the bottom on a phone');
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ insights: {}, offers: [] }) }) }));
  await phone.goto(`${base}/?t=${'E'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  check(await phone.getByText(/being prepared/).isVisible() && await phone.getByText('Add to Cart').count() === 0, 'no research: a short message, nothing invented and nothing to add');
  check(await phone.getByText(/Tap \+ to add a service/).count() === 0, 'the pricing hint is hidden when nothing can be added');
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
  check(await urecs.getByText('Customers who search for you find no page of your own').isVisible() && await urecs.getByText('Price on request').isVisible()
    && await urecs.getByRole('button', { name: 'Request price for AI Website' }).isVisible() && await urecs.getByText('Add to Cart').count() === 0,
    'a research problem whose service has no price is shown with Request Price, never hidden and never addable');
  check(await urecs.getByText('A problem Amuwa has no product for').isVisible() && await urecs.getByText(/will advise you on this/).isVisible(), 'a problem with no Amuwa product is still shown');
  check(await phone.getByText(/Use Request Price/).isVisible(), 'the recommendations explain that the price is on request');
  await urecs.getByRole('button', { name: 'Request price for AI Website' }).click();
  check((await phone.locator('textarea').inputValue()).includes('Please share the price for AI Website.'), 'Request Price opens the message to the Business Associate with the service named');
  await phone.getByRole('button', { name: 'Submit negotiation request' }).click();
  await phone.waitForTimeout(300);
  check(posted.length === 1 && posted[0].kind === 'CHANGES_REQUESTED' && posted[0].note.includes('AI Website') && (posted[0].addons ?? []).length === 0, 'the price request reaches the Business Associate as a request, with nothing added', posted);
  // the Business Associate's selling price: the same service is added to the cart and the total updates
  await phone.route('**/api/v1/public/proposals/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: snapshot({ offers: [{ ...unpricedOffers[0], price: 15000, status: 'PRICED' }] }) }) }));
  await phone.goto(`${base}/?t=${'P'.repeat(40)}`);
  await phone.getByRole('heading', { name: 'Ruby Jewellers', level: 1 }).waitFor();
  await phone.getByRole('button', { name: 'Add AI Website' }).click();
  await phone.waitForFunction(() => document.querySelector('[data-testid="quote-total"]')?.textContent?.includes('20,060'), null, { timeout: 4000 }).catch(() => {});
  check(await phone.getByTestId('quote-cart').getByText('AI Website').isVisible() && (await phone.getByTestId('quote-total').innerText()).includes('20,060'),
    'a service priced by the Business Associate is added to the quotation and the total updates (₹2,360 + ₹15,000 + GST)');
  await phone.close();
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== ALL PROPOSAL WEBSITE BROWSER TESTS PASSED (${passed}) ===`);
