// Google Maps reader. Logged out, one search page per client, no clicking, no scrolling, no login, and no attempt to get past a consent or CAPTCHA page:
// those are reported as "Access restricted". Runs in a real Chromium against a local fixture standing in for google.com.
import http from 'node:http';
import { chromium } from 'playwright-core';
import { egressLaunchArgs, registerEgress, startEgressProxy } from '../src/egress.mjs';
import { matchListing, ownNameTokens, readGoogleListing } from '../src/google.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const NOW = () => '2026-12-04T10:00:00.000Z';

// ---- which listing is this client? Distinctive words of the name must all be in the listing name; generic words and the city never count.
check(ownNameTokens('[SAMPLE] Smile Dental Clinic', 'Pune').join(',') === 'smile', 'a test tag, generic words and the city are dropped from the name', ownNameTokens('[SAMPLE] Smile Dental Clinic', 'Pune'));
check(ownNameTokens('Dental Clinic', 'Pune').length === 0, 'a name with nothing distinctive gives no tokens');
const cands = [{ name: 'Smile Dental Clinic, Pune', rating: 4.6 }, { name: 'Bright Teeth', rating: 4.9 }];
check(matchListing('Smile Dental Clinic', 'Pune', cands).kind === 'one' && matchListing('Smile Dental Clinic', 'Pune', cands).candidate.rating === 4.6, 'one listing whose name contains the client\'s distinctive words is the match');
check(matchListing('Smile Dental Clinic', 'Pune', [...cands, { name: 'Smile Dental Studio', rating: 4.1 }]).kind === 'several', 'two listings that could match are not guessed between');
check(matchListing('Smile Dental Clinic', 'Pune', [cands[1]]).kind === 'none' && matchListing('Smile Dental Clinic', 'Pune', []).kind === 'none', 'no listing carries the name: no match');
check(matchListing('Dental Clinic', 'Pune', cands).kind === 'unknown', 'a name with nothing distinctive cannot be matched, so it is left to confirm');

// ---- the page reading
const feed = items => `<div role="feed">${items.map(([n, r]) => `<div><a aria-label="${n}" href="/maps/place/${encodeURIComponent(n)}">x</a>${r ? `<span role="img" aria-label="${r} stars">${r}</span>` : '<span>No reviews</span>'}</div>`).join('')}</div>`;
const hits = [], modes = [];
const server = http.createServer((req, res) => {
  hits.push(req.url); modes.push(req.headers['sec-fetch-mode']); res.setHeader('content-type', 'text/html');
  const u = decodeURIComponent(req.url);
  if (u.includes('/maps/search/Smile')) res.end(`<title>Smile - Google Maps</title>${feed([['Bright Teeth', '4.9'], ['Smile Dental Clinic, Pune', '4.6']])}`);
  else if (u.includes('/maps/search/Late')) res.end(`<title>x</title><body>loading</body><script>setTimeout(()=>{document.body.innerHTML=${JSON.stringify(feed([['Late Dental Clinic, Pune', '4.2']]))}},1500)</script>`);
  else if (u.includes('/maps/search/Bright')) res.end(`<title>x</title>${feed([['Bright Teeth', '4.9']])}`);
  else if (u.includes('/maps/search/Many')) res.end(`<title>x</title>${feed([['Many Dental Clinic', '4.0'], ['Many Dental Studio', '4.2']])}`);
  else if (u.includes('/maps/search/Single')) { res.statusCode = 302; res.setHeader('location', '/maps/place/Single+Clinic'); res.end(); }
  else if (u.includes('/maps/place/')) res.end('<title>Single Clinic - Google Maps</title><h1>Single Clinic, Pune</h1><span role="img" aria-label="4.7 stars ">4.7</span>');
  else if (u.includes('/maps/search/Norating')) res.end(`<title>x</title>${feed([['Norating Dental Clinic', null]])}`);
  else if (u.includes('/maps/search/Consent')) { res.statusCode = 302; res.setHeader('location', '/consent?continue=x'); res.end(); }
  else if (u.startsWith('/consent')) res.end('<title>Before you continue to Google</title><body>Before you continue to Google Maps. We use cookies. Reject all Accept all</body>');
  else if (u.includes('/maps/search/Captcha')) { res.statusCode = 429; res.end('<body>Our systems have detected unusual traffic from your computer network. I\'m not a robot</body>'); }
  else if (u.includes('/maps/search/Nothing')) res.end("<title>x</title><body>Google Maps can't find Nothing Traders Pune</body>");
  else if (u.includes('/maps/search/Blank')) res.end('<title>Google Maps</title><body>loading</body>');
  else { res.statusCode = 500; res.end('no'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
// Like the worker, the browser reaches the network only through the egress proxy (which here is allowed to reach the local fixture only).
const proxy = await startEgressProxy({ isAllowedIp: ip => ip === '127.0.0.1', ports: [server.address().port] });
const browser = await chromium.launch({ headless: true, args: egressLaunchArgs(proxy) });
registerEgress(browser, proxy);
const read = (business, o = {}) => readGoogleListing(browser, { business, city: 'Pune', category: 'Dental clinic' }, { origin, guard: async () => {}, now: NOW, navTimeoutMs: 8000, settleMs: 500, waitMs: 700, ...o });

let r = await read('Smile Dental Clinic');
check(r.finding.key === 'google_listing' && r.finding.state === 'VERIFIED_PRESENT' && /Smile Dental Clinic, Pune/.test(r.finding.detail) && /\/maps\/place\//.test(r.finding.evidenceUrl), 'a matching listing is Verified present, named, with its Maps address', r.finding);
check(r.reviews.origin === 'google' && r.reviews.rating === 4.6 && r.reviews.count === null && /not shown/i.test(r.reviews.detail), 'its star rating is stored as read from Google; the review count is not invented', r.reviews);
r = await read('Single Clinic');
check(r.finding.state === 'VERIFIED_PRESENT' && r.reviews.rating === 4.7, 'a search that goes straight to one listing is read from that page', r);
r = await read('Late Dental Clinic', { waitMs: 6000 });
check(r.finding.state === 'VERIFIED_PRESENT' && r.reviews.rating === 4.2, 'results that Google draws a moment after the page loads are waited for', r.finding);
r = await read('Many Dental');
check(r.finding.state === 'REQUIRES_CONFIRMATION' && /more than one/i.test(r.finding.detail) && r.reviews.rating === null, 'several listings that could match: not guessed, left to confirm with the client', r);
r = await read('Norating Dental Clinic');
check(r.finding.state === 'VERIFIED_PRESENT' && r.reviews.rating === null && r.reviews.count === 0 && /no reviews/i.test(r.reviews.detail), 'a listing with no reviews yet says so', r.reviews);
r = await read('Bright Cafe');
check(r.finding.state === 'NO_VERIFIED_RESULT' && /no listing/i.test(r.finding.detail) && /does not prove/i.test(r.finding.detail), 'results with no listing carrying the name: No verified result found, and it says that proves nothing', r.finding);
r = await read('Nothing Traders');
check(r.finding.state === 'NO_VERIFIED_RESULT', 'Google saying it cannot find the name is No verified result found', r.finding);
r = await read('Consent Dental');
check(r.finding.state === 'ACCESS_RESTRICTED' && /consent|cookie/i.test(r.finding.detail) && /not answered|not bypass|by hand/i.test(r.finding.detail), 'a consent page is Access restricted and is not clicked through', r.finding);
r = await read('Captcha Dental');
check(r.finding.state === 'ACCESS_RESTRICTED' && /unusual traffic|automated/i.test(r.finding.detail) && /not bypass|not answered|by hand/i.test(r.finding.detail), 'a CAPTCHA / unusual-traffic page is Access restricted and nothing tries to get past it', r.finding);
check(r.reviews.rating === null && r.reviews.state === 'ACCESS_RESTRICTED', 'a blocked reading stores no rating', r.reviews);
r = await read('Blank Dental');
check(r.finding.state === 'UNABLE_TO_VERIFY', 'a page that shows no results at all is Unable to verify', r.finding);
hits.length = 0;
r = await read('Smile Dental Clinic', { guard: async () => { throw new Error('This address is not allowed.'); } });
check(r.finding.state === 'UNABLE_TO_VERIFY' && /not allowed/.test(r.finding.detail) && hits.length === 0, 'the address guard applies and nothing is requested when it refuses', r.finding);
hits.length = 0;
r = await readGoogleListing(browser, { business: '', city: 'Pune' }, { origin, guard: async () => {}, now: NOW });
check(r.finding.state === 'REQUIRES_CONFIRMATION' && hits.length === 0, 'with no business name nothing is searched');
r = await readGoogleListing(browser, { business: 'Smile Dental Clinic', city: null }, { origin, guard: async () => {}, now: NOW, navTimeoutMs: 8000, settleMs: 500 });
check(r.finding.state === 'REQUIRES_CONFIRMATION' && /city/i.test(r.finding.detail) && hits.length === 0, 'with no city the search would be a guess, so nothing is searched');
check(browser.contexts().length === 0, 'every browser context is closed');

await browser.close();
await proxy.close();
server.close();
console.log(`${passed} google checks passed`);
process.exit(0);
