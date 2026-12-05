// Site analysis in a real Chromium against a local test server: what is returned for a good page, a blocked redirect, an error status, a refused
// connection and a page that never answers, and that the browser context is always closed. A stub guard stands in for "public" so the local server is reachable.
import http from 'node:http';
import { chromium } from 'playwright-core';
import { analyzeSite, analyzeSiteFull } from '../src/analyze.mjs';
import { assertPublicUrl } from '../src/guard.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const NOW = () => '2026-12-03T10:00:00.000Z';
const by = (r, k) => r.find(x => x.key === k);

const FULL = `<html><head><title>Smile Clinic</title><meta name="description" content="Family dentists in Pune"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
  <a href="https://wa.me/919999999999">WhatsApp us</a><a href="https://calendly.com/x/y">Book an appointment</a></body></html>`;
const hits = [];
const server = http.createServer((req, res) => {
  hits.push(req.url);
  if (req.url === '/ok') { res.setHeader('content-type', 'text/html'); res.end(FULL); }
  else if (req.url === '/redirect') { res.statusCode = 302; res.setHeader('location', '/secret'); res.end(); }
  else if (req.url === '/rich') { res.setHeader('content-type', 'text/html'); res.end(`<html><head><title>Rich</title><script type="application/ld+json">{"@type":"Dentist","aggregateRating":{"ratingValue":"4.6","reviewCount":88}}</script></head><body><a href="/about">About</a><a href="https://www.instagram.com/smile.clinic/">Insta</a><a href="mailto:a@b.c">Mail</a></body></html>`); }
  else if (req.url === '/chain') { res.statusCode = 302; res.setHeader('location', '/redirect'); res.end(); }
  else if (req.url === '/to-ok') { res.statusCode = 301; res.setHeader('location', '/ok'); res.end(); }
  else if (req.url === '/loop') { res.statusCode = 302; res.setHeader('location', '/loop'); res.end(); }
  else if (req.url === '/js-redirect') { res.setHeader('content-type', 'text/html'); res.end(`<html><head><title>Moving</title></head><body><script>addEventListener('load', () => setTimeout(() => location.replace('/ok'), 0));</script></body></html>`); }
  else if (req.url === '/secret') { res.setHeader('content-type', 'text/html'); res.end('<title>internal</title>'); }
  else if (req.url === '/forbidden') { res.statusCode = 403; res.setHeader('content-type', 'text/html'); res.end('<title>No</title>'); }
  else if (req.url === '/slow') { setTimeout(() => { res.end('late'); }, 3000); }
  else { res.statusCode = 404; res.end('no'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const allow = async u => { if (new URL(u).pathname === '/secret') throw new Error('This address is not allowed.'); };

const browser = await chromium.launch({ headless: true });
const run = (path, opts = {}) => analyzeSite(browser, base + path, { guard: allow, now: NOW, navTimeoutMs: 8000, ...opts });

// ---- a good page
let r = await run('/ok');
check(by(r, 'website')?.state === 'VERIFIED_PRESENT' && /Smile Clinic/.test(by(r, 'website').detail) && by(r, 'website').evidenceUrl.endsWith('/ok'), 'a page that loads is Verified present, with its title and address', by(r, 'website'));
check(by(r, 'booking')?.state === 'VERIFIED_PRESENT' && by(r, 'whatsapp')?.state === 'VERIFIED_PRESENT' && by(r, 'chat')?.state === 'NOT_DETECTED' && by(r, 'mobile') !== undefined, 'the page signals are read from the loaded page');
check(browser.contexts().length === 0, 'the browser context is closed afterwards');

// ---- the links and the rating a page states about itself
let full = await analyzeSiteFull(browser, base + '/rich', { guard: allow, now: NOW, navTimeoutMs: 8000 });
check(full.findings[0].state === 'VERIFIED_PRESENT' && full.links.includes('https://www.instagram.com/smile.clinic/') && full.links.includes(base + '/about') && !full.links.some(l => l.startsWith('mailto:')) && full.rating?.value === 4.6 && full.rating.count === 88, 'the page links (absolute, web only) and the rating it states are returned with the findings', { links: full.links, rating: full.rating });
full = await analyzeSiteFull(browser, base + '/forbidden', { guard: allow, now: NOW, navTimeoutMs: 8000 });
check(full.findings[0].state === 'UNABLE_TO_VERIFY' && full.links.length === 0 && full.rating === null, 'a page that could not be read returns no links and no rating');

// ---- the page's own words about itself (title, description, main headings): the words the niche rules read
let about = await analyzeSiteFull(browser, base + '/ok', { guard: allow, now: NOW, navTimeoutMs: 8000 });
check(/Smile Clinic/.test(about.about) && /Family dentists in Pune/.test(about.about) && about.about.length <= 1500, 'a loaded page returns its title and description as `about`', about.about);
const moved = await analyzeSiteFull(browser, base + '/js-redirect', { guard: allow, now: NOW, navTimeoutMs: 8000 });
check(moved.findings[0].state === 'VERIFIED_PRESENT', 'a page that sends itself elsewhere with a script right after loading is still read, not a crash', moved.findings[0]);
about = await analyzeSiteFull(browser, base + '/forbidden', { guard: allow, now: NOW, navTimeoutMs: 8000 });
check(about.about === '', 'a page that could not be read has no about text');

// ---- a redirect into a blocked address is stopped before it is fetched
hits.length = 0;
r = await run('/redirect');
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && /not allowed/i.test(by(r, 'website').detail) && !hits.includes('/secret'), 'a redirect to a blocked address is refused and never requested', { r: by(r, 'website'), hits });
check(r.every(f => f.state !== 'NOT_DETECTED'), 'a blocked page yields no "not detected" claims');

// ---- a redirect chain is guarded at every hop; an allowed redirect reports where it ended
hits.length = 0;
r = await run('/chain');
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && !hits.includes('/secret'), 'a second redirect into a blocked address is refused too', { hits });
r = await run('/to-ok');
check(by(r, 'website')?.state === 'VERIFIED_PRESENT' && by(r, 'website').evidenceUrl.endsWith('/ok') && by(r, 'booking')?.state === 'VERIFIED_PRESENT', 'an allowed redirect is followed and the final address is the evidence', by(r, 'website'));
r = await run('/loop');
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && /redirected too many/i.test(by(r, 'website').detail), 'a redirect loop stops with a plain message', by(r, 'website'));

// ---- the start address itself is blocked
hits.length = 0;
r = await analyzeSite(browser, base + '/ok', { guard: async () => { throw new Error('This address is not allowed.'); }, now: NOW, navTimeoutMs: 8000 });
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && hits.length === 0, 'a blocked start address is never requested', { hits });

// ---- a name that does not exist is "not found" in plain words (and nothing is requested)
hits.length = 0;
r = await analyzeSite(browser, 'http://dead-domain.example/', { guard: u => assertPublicUrl(u, { lookup: async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND dead-domain.example'), { code: 'ENOTFOUND' }); } }), now: NOW, navTimeoutMs: 8000 });
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && by(r, 'website').detail === 'The address was not found.' && r.every(f => f.state !== 'NOT_DETECTED'), 'a website whose name does not exist is Unable to verify with "The address was not found."', by(r, 'website'));

// ---- error status, refused connection, no answer
r = await run('/forbidden');
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && by(r, 'website').detail === 'HTTP 403' && r.every(f => f.state !== 'NOT_DETECTED'), 'a 403 is Unable to verify, never "not detected"', r);
r = await analyzeSite(browser, 'http://127.0.0.1:1/', { guard: async () => {}, now: NOW, navTimeoutMs: 8000 });
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && /refused/i.test(by(r, 'website').detail) && !/ERR_|net::/.test(by(r, 'website').detail), 'a refused connection is worded in plain words', by(r, 'website'));
r = await run('/slow', { navTimeoutMs: 800 });
check(by(r, 'website')?.state === 'UNABLE_TO_VERIFY' && /too long/i.test(by(r, 'website').detail), 'a page that does not answer in time is Unable to verify', by(r, 'website'));
check(browser.contexts().length === 0, 'every context is closed after failures too');

await browser.close();
server.close();
console.log(`${passed} analysis checks passed`);
process.exit(0);
