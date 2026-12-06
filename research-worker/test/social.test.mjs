// Social and review readers. Only what a logged-out visitor is served is read; a login wall, a missing profile or a failed load are each reported as such (never as "the client has none").
// The parts that read a page run in a real Chromium against a local fixture server standing in for instagram.com.
import http from 'node:http';
import { chromium } from 'playwright-core';
import { googleFromWebsite, parseInstagramProfile, ratingFromJsonLd, readInstagram, socialLinks } from '../src/social.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const NOW = () => '2026-12-03T10:00:00.000Z';

// ---- links found on the client's website
const L = socialLinks([
  'https://www.facebook.com/smile', 'https://www.instagram.com/p/ABC123/', 'https://instagram.com/explore/tags/dental/', 'https://www.instagram.com/smile.clinic_pune/?hl=en',
  'https://www.instagram.com/other_account/', 'https://maps.app.goo.gl/AbCd12', 'https://example.com/',
]);
check(L.instagramHandle === 'smile.clinic_pune', 'the first Instagram profile link is the handle; post, tag and explore links are not profiles', L);
check(socialLinks(['https://www.instagram.com/accounts/login/', 'https://www.instagram.com/reel/XYZ/', 'https://www.instagram.com/']).instagramHandle === null, 'login, reel and home links give no handle');
check(socialLinks(['https://www.instagram.com/' + 'a'.repeat(40) + '/']).instagramHandle === null && socialLinks(['https://www.instagram.com/bad handle/']).instagramHandle === null, 'a handle that is too long or not valid is ignored');
check(socialLinks(['https://evilinstagram.com/smile/', 'https://instagram.com.evil.example/smile/']).instagramHandle === null, 'look-alike domains are not Instagram');
for (const u of ['https://www.google.com/maps/place/Smile+Clinic/@18.5,73.8,17z', 'https://maps.google.com/?cid=123', 'https://g.page/smile-clinic', 'https://maps.app.goo.gl/AbCd12', 'https://goo.gl/maps/xyz', 'https://search.google.com/local/reviews?placeid=abc']) {
  check(socialLinks([u]).googleLink === u, `a Google listing link is recognised: ${u.slice(8, 40)}`);
}
check(socialLinks(['https://www.google.com/search?q=dentist', 'https://evilgoogle.com/maps/x']).googleLink === null, 'a Google search page or a look-alike is not a listing link');

// ---- a rating the website itself states (JSON-LD)
check(JSON.stringify(ratingFromJsonLd(['{"@type":"Dentist","aggregateRating":{"@type":"AggregateRating","ratingValue":"4.8","reviewCount":120}}'])) === '{"value":4.8,"count":120}', 'a stated rating and review count are read from the page data');
check(JSON.stringify(ratingFromJsonLd(['{"@graph":[{"@type":"WebSite"},{"@type":"LocalBusiness","aggregateRating":{"ratingValue":4.5,"ratingCount":"30"}}]}'])) === '{"value":4.5,"count":30}', 'it is found inside a graph, with ratingCount as well');
check(ratingFromJsonLd(['not json', '{"aggregateRating":{"ratingValue":9,"reviewCount":5}}', '{"aggregateRating":{"ratingValue":"x"}}']) === null, 'broken data and impossible ratings (above 5) are ignored');
check(JSON.stringify(ratingFromJsonLd(['{"aggregateRating":{"ratingValue":4}}'])) === '{"value":4,"count":null}', 'a rating without a count keeps the rating only');

// ---- Google listing from the website: never a gap, never claims Google confirmed anything
let g = googleFromWebsite({ loaded: true, link: 'https://g.page/smile', rating: { value: 4.8, count: 120 }, url: 'https://smile.example/', now: NOW });
check(g.finding.key === 'google_listing' && g.finding.state === 'VERIFIED_PRESENT' && g.finding.evidenceUrl === 'https://g.page/smile' && /not opened/i.test(g.finding.detail), 'a listing link on the website is recorded as a link, and says the listing was not opened', g.finding);
check(g.reviews.origin === 'website' && g.reviews.rating === 4.8 && g.reviews.count === 120 && /stated on the client's website/i.test(g.reviews.detail) && /not checked on google/i.test(g.reviews.detail), 'a rating is labelled as stated by the website, not checked on Google', g.reviews);
g = googleFromWebsite({ loaded: true, link: null, rating: null, url: 'https://smile.example/', now: NOW });
check(g.finding.state === 'REQUIRES_CONFIRMATION' && g.reviews.state === 'REQUIRES_CONFIRMATION' && g.reviews.rating === null && g.finding.state !== 'NO_VERIFIED_RESULT', 'no link and no rating: to confirm with the client, never "no verified result" (nothing was searched)', g);
g = googleFromWebsite({ loaded: false, link: null, rating: null, url: 'https://smile.example/', now: NOW });
check(g.finding.state === 'REQUIRES_CONFIRMATION' && /could not be read/i.test(g.finding.detail), 'when the website could not be read the listing was not looked for, and it says so');

// ---- reading an Instagram profile page
check(JSON.stringify(parseInstagramProfile({ og: '684M followers, 182 following, 8,666 posts – see Instagram photos and videos from Instagram (@instagram)', title: 'Instagram (@instagram) • Instagram photos', text: 'Log in Sign up' })) === '{"kind":"profile","followers":"684M","following":"182","posts":"8,666"}', 'followers, following and posts are read from the page description');
check(parseInstagramProfile({ og: '1 follower, 0 following, 1 post', title: 'x', text: '' }).followers === '1', 'singular wording is read too');
check(parseInstagramProfile({ og: null, title: 'Page Not Found • Instagram', text: "Sorry, this page isn't available." }).kind === 'notfound', 'a missing profile is recognised');
check(parseInstagramProfile({ og: null, title: 'Instagram', text: 'Log in to continue Sign up' }).kind === 'restricted', 'a login wall with no counts is "restricted"');
check(parseInstagramProfile({ og: 'something else', title: 'Instagram', text: 'Please wait a few minutes before you try again.' }).kind === 'restricted', 'a rate-limit page is "restricted" too');

const page = (title, og, body) => `<html><head><title>${title}</title>${og ? `<meta property="og:description" content="${og}">` : ''}</head><body>${body}</body></html>`;
const hits = [], modes = [];
const server = http.createServer((req, res) => {
  hits.push(req.url); modes.push(req.headers['sec-fetch-mode'] ?? 'none'); res.setHeader('content-type', 'text/html');
  if (req.url.startsWith('/smile.clinic')) res.end(page('Smile Clinic (@smile.clinic) • Instagram photos', '2,345 followers, 210 following, 87 posts – see photos', 'Log in Sign up Smile Clinic'));
  else if (req.url.startsWith('/gone')) { res.statusCode = 404; res.end(page('Page Not Found • Instagram', null, "Sorry, this page isn't available.")); }
  else if (req.url.startsWith('/maybe')) res.end(page('Instagram', null, "Log in Profile isn't available The link may be broken, or the profile may have been removed."));
  else if (req.url.startsWith('/walled')) res.end(page('Instagram', null, 'Log in to see more Sign up'));
  else if (req.url.startsWith('/hop')) { res.statusCode = 302; res.setHeader('location', 'http://blocked.test:1/x'); res.end(); }
  else if (req.url.startsWith('/slow')) setTimeout(() => res.end('late'), 3000);
  else { res.statusCode = 500; res.end('no'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const read = (handle, opts = {}) => readInstagram(browser, handle, { origin, guard: async () => {}, now: NOW, navTimeoutMs: 8000, ...opts });

let f = await read('smile.clinic');
check(f.key === 'instagram' && f.state === 'VERIFIED_PRESENT' && f.evidenceUrl === `${origin}/smile.clinic/` && /@smile\.clinic/.test(f.detail) && /2,345 followers/.test(f.detail) && /87 posts/.test(f.detail), 'a public profile is Verified present with its follower and post counts and its address', f);
f = await read('gone');
check(f.state === 'UNABLE_TO_VERIFY' && /does not open a profile/i.test(f.detail) && f.state !== 'NOT_DETECTED', 'a link to a profile Instagram says is not available is Unable to verify, with that reason', f);
f = await read('maybe');
check(f.state === 'ACCESS_RESTRICTED' && /automated/i.test(f.detail) && /by hand/i.test(f.detail) && !/does not open a profile/i.test(f.detail), 'a 200 answer saying the profile is not available could be a block on automated visitors, so it is not called a broken link', f);
f = await read('walled');
check(f.state === 'ACCESS_RESTRICTED' && /login/i.test(f.detail), 'a login wall is Access restricted', f);
f = await read('slow', { navTimeoutMs: 700 });
check(f.state === 'UNABLE_TO_VERIFY' && /too long/i.test(f.detail), 'a page that does not answer is Unable to verify', f);
f = await read('smile.clinic', { guard: async () => { throw new Error('This address is not allowed.'); } });
check(f.state === 'UNABLE_TO_VERIFY' && /not allowed/.test(f.detail), 'the address guard applies to the Instagram page too', f);
check(browser.contexts().length === 0, 'every browser context is closed');
hits.length = 0;
f = await read('x'.repeat(60));
check(f.state === 'UNABLE_TO_VERIFY' && hits.length === 0, 'an invalid handle is never requested');

await browser.close();
server.close();
console.log(`${passed} social checks passed`);
process.exit(0);
