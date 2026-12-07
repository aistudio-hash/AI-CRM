// Google Places, Tavily and Exa (places.mjs, search.mjs, quota.mjs) and how a run uses them. No network: every request is answered here.
import { googlePlaceListing, NEAR_MASK, OWN_MASK, placeLink, placesClient } from '../src/places.mjs';
import { freeAllowances, quotaBook } from '../src/quota.mjs';
import { searchClient, searchInstagram, searchWebsite } from '../src/search.mjs';
import { competitorFinder } from '../src/worker.mjs';
import { runJob } from '../src/run.mjs';

let passed = 0;
const check = (cond, name, info) => { if (!cond) { console.error(`FAILED: ${name}`, info ?? ''); process.exit(1); } passed++; console.log(`ok - ${name}`); };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const book = (caps = {}) => quotaBook({ caps: { places_text_enterprise: 5, places_text_pro: 5, tavily: 5, exa: 5, ...caps } });

// ---- free allowances
{
  const a = freeAllowances({});
  check(a.places_text_enterprise === 7000 && a.places_text_pro === 35000 && a.tavily === 1000 && a.exa === 2500, 'default allowances: Google India 7,000 Enterprise / 35,000 Pro, Tavily 1,000, Exa 2,500', a);
  check(freeAllowances({ GOOGLE_PLACES_ENTERPRISE_FREE: '1000', GOOGLE_PLACES_PRO_FREE: '5000' }).places_text_enterprise === 1000, 'the global caps can be set for a billing account without India pricing');
  let ms = Date.parse('2026-12-31T23:00:00Z');
  const q = quotaBook({ caps: { tavily: 2 }, nowMs: () => ms });
  check(q.take('tavily') && q.take('tavily') && !q.take('tavily'), 'nothing is sent once the free allowance of the month is used');
  ms = Date.parse('2027-01-01T01:00:00Z');
  check(q.take('tavily'), 'a new month starts a new allowance');
  q.exhaust('tavily');
  check(!q.take('tavily') && q.left('tavily') === 0, 'a provider that said "used up" is not asked again this month');
}

// ---- Google Places: off without a key, the field masks, matching, nothing stored but the place id
{
  check(placesClient('', { quota: book() }) === null && placesClient(undefined, { quota: book() }) === null, 'no GOOGLE_PLACES_API_KEY: Google is never asked');
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, mask: init.headers['X-Goog-FieldMask'], key: init.headers['X-Goog-Api-Key'], body: JSON.parse(init.body) });
    const b = JSON.parse(init.body);
    if (/Kayani Bakery/.test(b.textQuery)) return json(200, { places: [
      { id: 'ChIJkayani000001', displayName: { text: 'Kayani Bakery' }, formattedAddress: 'East Street, Camp, Pune, Maharashtra', rating: 4.5, userRatingCount: 18000, websiteUri: 'https://kayanibakery.example', businessStatus: 'OPERATIONAL', primaryType: 'bakery', primaryTypeDisplayName: { text: 'Bakery' }, location: { latitude: 18.51, longitude: 73.88 } },
      { id: 'ChIJkayani000002', displayName: { text: 'Kayani Bakery' }, formattedAddress: 'Somewhere, Mumbai', businessStatus: 'OPERATIONAL' }] });
    if (/Bakery in Pune/.test(b.textQuery)) return json(200, { places: [
      { id: 'ChIJkayani000001', displayName: { text: 'Kayani Bakery' }, formattedAddress: 'Camp, Pune' },
      { id: 'ChIJrival0000001', displayName: { text: 'Royal Bakery' }, formattedAddress: 'Camp, Pune', primaryTypeDisplayName: { text: 'Bakery' }, businessStatus: 'OPERATIONAL' },
      { id: 'ChIJrival0000002', displayName: { text: 'Old Bakery' }, formattedAddress: 'Pune', businessStatus: 'CLOSED_PERMANENTLY' }] });
    return json(200, {});
  };
  const quota = book();
  const c = placesClient('test-key', { quota, fetchImpl });
  const g = await googlePlaceListing(c, { business: 'Kayani Bakery [QA]', city: 'Pune' }, () => '2026-12-05T00:00:00.000Z');
  check(calls[0].mask === OWN_MASK && !/phone/i.test(OWN_MASK) && !/reviews/.test(OWN_MASK) && calls[0].body.textQuery === 'Kayani Bakery Pune', 'own listing: the Enterprise field mask with no phone and no review text, and no test tag in the query', calls[0]);
  check(g.finding.state === 'VERIFIED_PRESENT' && g.placeId === 'ChIJkayani000001' && g.finding.evidenceUrl === placeLink('ChIJkayani000001'), 'the listing in the client\'s city is matched (the same name in Mumbai is not)', g.finding);
  check(g.website === 'https://kayanibakery.example' && g.near.location.latitude === 18.51, 'its website and location are passed on for this run only');
  const stored = JSON.stringify({ finding: g.finding, reviews: g.reviews });
  check(!/4\.5|18000|East Street|Camp/.test(stored) && g.reviews.rating === null && g.reviews.count === null, 'Google\'s rating, review count and address are not put into what is stored', stored);
  const near = await c.nearby({ business: 'Kayani Bakery', category: 'Bakery', city: 'Pune', near: g.near });
  check(calls[1].mask === NEAR_MASK && !/rating|website|phone|userRatingCount/i.test(NEAR_MASK), 'competitors: Pro fields only (no rating, website or phone, so no Enterprise charge)');
  check(calls[1].body.locationBias?.circle?.center?.latitude === 18.51, 'competitors are looked for around the client\'s own listing');
  check(near.length === 1 && near[0].sourceUrl === placeLink('ChIJrival0000001') && near[0].placeId === 'ChIJrival0000001', 'the client itself and closed businesses are left out', near);
  check(quota.left('places_text_enterprise') === 4 && quota.left('places_text_pro') === 4, 'each request is counted against its own SKU allowance');
  const none = await googlePlaceListing(placesClient('k', { quota: book({ places_text_enterprise: 0 }), fetchImpl: async () => { throw new Error('must not be called'); } }), { business: 'Kayani Bakery', city: 'Pune' });
  check(none === null, 'allowance used up: Google is not asked and the run falls back (no "not found" claimed)');
  const q403 = book();
  const refused = placesClient('bad', { quota: q403, fetchImpl: async () => json(403, { error: { status: 'PERMISSION_DENIED' } }) });
  check((await refused.own({ business: 'Kayani Bakery', city: 'Pune' })) === null && q403.left('places_text_pro') === 0, 'a refused key or disabled API stops Google lookups until the worker restarts');
}

// ---- competitors: Google first, the free map when Google has nothing
{
  let osmAsked = 0;
  const osm = async () => { osmAsked++; return { state: 'VERIFIED_PRESENT', detail: 'map', items: [{ name: 'Map Bakery' }], source: { url: 'x', provider: 'openstreetmap' } }; };
  const fromGoogle = await competitorFinder({ places: { nearby: async () => [{ name: 'Royal Bakery', placeId: 'ChIJrival0000001', sourceUrl: placeLink('ChIJrival0000001') }] }, osm })({ city: 'Pune', category: 'Bakery' });
  check(fromGoogle.source.provider === 'google_places' && osmAsked === 0, 'Google Places answers first when it is on');
  const fallback = await competitorFinder({ places: { nearby: async () => null }, osm })({ city: 'Pune', category: 'Bakery' });
  check(fallback.source.provider === 'openstreetmap' && osmAsked === 1, 'Google not available or used up: the free map servers are asked as before');
  check((await competitorFinder({ places: null, osm })({})).source.provider === 'openstreetmap', 'no Google key: the free map only');
}

// ---- web search: Tavily first, Exa when Tavily is used up, results picked by the name rules
{
  check(searchClient({ keys: {}, quota: book() }) === null, 'no TAVILY_API_KEY or EXA_API_KEY: nothing is searched');
  const asked = [];
  let tavilyStatus = 432;
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push({ url, body, headers: init.headers });
    if (url.includes('tavily')) return json(tavilyStatus, tavilyStatus === 200 ? { results: [{ url: 'https://www.justdial.com/Pune/Kayani-Bakery', title: 'Kayani Bakery - Justdial' }, { url: 'https://kayanibakery.example/menu', title: 'Kayani Bakery' }] } : { detail: { error: 'limit' } });
    return json(200, { results: body.includeDomains ? [{ url: 'https://www.instagram.com/p/abc/', title: 'post' }, { url: 'https://www.instagram.com/someoneelse/', title: 'Cakes' }, { url: 'https://www.instagram.com/kayanibakerypune/', title: 'Kayani Bakery (@kayanibakerypune)' }] : [] });
  };
  const quota = book();
  const search = searchClient({ keys: { tavily: 'tvly-test', exa: 'exa-test' }, quota, fetchImpl });
  const ig = await searchInstagram(search, { business: 'Kayani Bakery [QA]', city: 'Pune' });
  check(asked[0].url.includes('tavily') && asked[0].headers.Authorization === 'Bearer tvly-test' && asked[0].body.search_depth === 'basic', 'Tavily is asked first, with a basic search (1 credit)');
  check(asked[1].url.includes('exa') && asked[1].headers['x-api-key'] === 'exa-test' && asked[1].body.type === 'lite' && asked[1].body.includeDomains[0] === 'instagram.com', 'Tavily said its allowance is used up (432): Exa Lite answers the same search');
  check(ig?.handle === 'kayanibakerypune' && ig.provider === 'exa', 'only a profile whose handle or title carries the business name is kept (no posts, no other accounts)', ig);
  check(!quota.take('tavily'), 'Tavily is not asked again this month after it said "used up"');
  tavilyStatus = 200;
  const site = await searchWebsite(searchClient({ keys: { tavily: 't' }, quota: book(), fetchImpl }), { business: 'Kayani Bakery', city: 'Pune' });
  check(site?.url === 'https://kayanibakery.example/' && site.provider === 'tavily', 'the website is the result whose address carries the name; a directory listing is never the website', site);
  check((await searchWebsite(searchClient({ keys: { tavily: 't' }, quota: book({ tavily: 0 }), fetchImpl }), { business: 'Kayani Bakery', city: 'Pune' })) === null, 'every search allowance used up: no website is claimed');
}

// ---- Instagram by search must be in the client's city (7 Dec: @zarafitnessuk was taken for a Kharghar studio)
{
  const { namesCity } = await import('../src/search.mjs');
  check(namesCity('Pune', 'kayanibakerypune', '') && namesCity('Kharghar', 'zarafit', 'Zara Fitness, Sector 20, Kharghar, Navi Mumbai'), 'the city in the handle or in the result text places the account');
  check(!namesCity('Kharghar', 'zarafitnessuk', 'Zara Fitness (@zarafitnessuk) • Instagram photos and videos'), 'a same-name account whose result never names the city is not placed there');
  const results = { first: [{ url: 'https://www.instagram.com/zarafitnessuk/', title: 'Zara Fitness (@zarafitnessuk)', snippet: 'Personal training in London' }],
    second: [{ url: 'https://www.instagram.com/zarasfitnessstudio/', title: "Zara's Fitness Studio", snippet: 'Ladies gym in Kharghar, Navi Mumbai' }] };
  let n = 0;
  const search = async () => ({ provider: 'tavily', results: n++ === 0 ? results.first : results.second });
  const hit = await searchInstagram(search, { business: "Zara's Fitness Studio", city: 'Kharghar', category: 'Fitness' });
  check(hit?.handle === 'zarasfitnessstudio' && hit.cityMatch === true, 'the account whose result names the city wins over an earlier same-name one elsewhere', hit);
  const only = await searchInstagram(async () => ({ provider: 'tavily', results: results.first }), { business: "Zara's Fitness Studio", city: 'Kharghar', category: 'Fitness' });
  check(only?.handle === 'zarafitnessuk' && only.cityMatch === false, 'only a same-name account elsewhere: returned as a candidate, marked not in the city', only);

  const at = () => '2026-12-07T06:00:00.000Z';
  const done = [];
  await runJob({ jobId: 'z1', business: "Zara's Fitness Studio", category: 'Fitness', city: 'Kharghar', scopeWebsite: null }, {
    now: at, progress: async () => true, finish: async (id, status, report) => { done.push(report); return true; },
    analyze: async () => ({ findings: [{ key: 'website', state: 'NO_VERIFIED_RESULT', evidenceUrl: null, detail: 'none', checkedAt: at() }], links: [], about: '' }),
    findBusiness: async () => ({ name: "Zara's Fitness Studio", website: null, instagram: null, url: 'https://www.openstreetmap.org/node/1', address: 'Kharghar', mapTag: 'leisure=fitness_centre' }),
    searchWebsite: async () => null,
    searchInstagram: async () => ({ handle: 'zarafitnessuk', url: 'https://www.instagram.com/zarafitnessuk/', provider: 'tavily', cityMatch: false }),
    readInstagram: async h => ({ key: 'instagram', state: 'VERIFIED_PRESENT', evidenceUrl: `https://www.instagram.com/${h}/`, detail: `Public profile @${h}: 277 followers, 32 posts.`, checkedAt: at() }),
    discover: async () => ({ state: 'NO_VERIFIED_RESULT', detail: 'none', items: [], source: null }),
    catalogue: [], recommend: () => ({ recommendations: [], toConfirm: [], suggestions: [] }),
  });
  const r = done[0];
  const ig = r.findings.find(f => f.key === 'instagram');
  check(ig.state === 'REQUIRES_CONFIRMATION' && /Possible profile only/.test(ig.detail) && /Kharghar/.test(ig.detail), 'in the report it is a possible profile to confirm, not a verified one', ig);
  check(r.social.instagramHandle === null && r.identity.confidence !== 'LIKELY', 'it is not the client\'s handle and gives the identity check no evidence', r.identity);
}

// ---- a full run with the new providers
{
  const at = () => '2026-12-05T10:00:00.000Z';
  const log = { finish: [], analysed: [] };
  const deps = {
    now: at,
    progress: async () => true,
    finish: async (id, status, report, error) => { log.finish.push({ status, report, error }); return true; },
    analyze: async url => { log.analysed.push(url); return { findings: [{ key: 'website', state: 'VERIFIED_PRESENT', evidenceUrl: url, detail: 'Kayani Bakery, Pune', checkedAt: at() }], links: [], rating: null, about: 'Kayani Bakery Pune' }; },
    findBusiness: async () => null,
    findPlace: async () => ({ finding: { key: 'google_listing', state: 'VERIFIED_PRESENT', evidenceUrl: placeLink('ChIJkayani000001'), detail: 'Google Maps lists this business.', checkedAt: at() },
      reviews: { state: 'VERIFIED_PRESENT', origin: 'google', rating: null, count: null, placeId: 'ChIJkayani000001', evidenceUrl: placeLink('ChIJkayani000001'), detail: 'live', checkedAt: at() },
      website: 'https://kayanibakery.example', placeId: 'ChIJkayani000001', near: { id: 'ChIJkayani000001', location: { latitude: 1, longitude: 2 }, typeLabel: 'Bakery' } }),
    searchWebsite: async () => { throw new Error('a website was found already: no search'); },
    searchInstagram: async () => ({ handle: 'kayanibakerypune', url: 'https://www.instagram.com/kayanibakerypune/', provider: 'tavily' }),
    readInstagram: async h => ({ key: 'instagram', state: 'VERIFIED_PRESENT', evidenceUrl: `https://www.instagram.com/${h}/`, detail: 'Profile loaded.', checkedAt: at() }),
    discover: async j => { log.near = j.near; return { state: 'VERIFIED_PRESENT', detail: '1 nearby', items: [{ name: 'Royal Bakery', tags: { description: 'Bakery' }, website: null, phone: null, sourceUrl: placeLink('ChIJrival0000001') }], source: { url: 'https://www.google.com/maps', provider: 'google_places', checkedAt: at() } }; },
    catalogue: [], recommend: () => ({ recommendations: [], toConfirm: [], suggestions: [] }),
  };
  const out = await runJob({ jobId: 'j1', business: 'Kayani Bakery', category: 'Bakery', city: 'Pune', scopeWebsite: null }, deps);
  const r = log.finish[0].report;
  check((out === 'COMPLETED' || out === 'PARTIAL') && log.analysed[0] === 'https://kayanibakery.example' && /Google Maps listing/.test(r.findings.find(f => f.key === 'website').detail), 'no website on file: the one on the Google listing is opened and checked, and the finding says where it came from');
  check(r.business.googlePlaceId === 'ChIJkayani000001' && r.findings.find(f => f.key === 'google_listing').state === 'VERIFIED_PRESENT', 'the report keeps the Google place ID for the live details');
  const ig = r.findings.find(f => f.key === 'instagram');
  check(ig.state === 'VERIFIED_PRESENT' && /web search/.test(ig.detail) && /confirm/.test(ig.detail) && r.social.instagramHandle === 'kayanibakerypune', 'an Instagram profile found by search is checked like a linked one and marked as found by search', ig);
  check(!r.identity.evidence.some(e => /links to/.test(e)), 'the identity check does not claim the website links to a handle found by search', r.identity);
  check(log.near?.id === 'ChIJkayani000001', 'competitors are looked for around the client\'s Google listing');
  check(r.competitors.items[0].name === '' && r.competitors.items[0].sourceUrl === placeLink('ChIJrival0000001'), 'a competitor from Google is stored by its place link only, never its name (Google\'s storage terms)', r.competitors.items[0]);
  check(r.sources.some(s => s.provider === 'google_places' && s.title === 'Google Maps') && r.sources.some(s => s.provider === 'tavily'), 'the sources name Google Maps and the search provider');
}


// ---- accuracy rules (5 Dec): trade from the name, a second search query, more identity signals
{
  const { tradeFromName, categoryFilters } = await import('../src/competitors.mjs');
  const { identityCheck } = await import('../src/cq.mjs');
  check(tradeFromName("Dr. Khanna's Dental Care") === 'Dental clinic' && categoryFilters(tradeFromName("Dr. Khanna's Dental Care")).every(f => /dentist/.test(f)), 'a dental clinic filed under Healthcare is compared with dentists only (no hospitals or child specialists)');
  check(tradeFromName('American Express Bakery') === 'Bakery' && tradeFromName('Cake of The Day') === 'Bakery' && categoryFilters('Bakery').join() === 'shop=bakery', 'a bakery is compared with bakeries, not restaurants or dining halls');
  check(tradeFromName('Crest Real Estate') === null && tradeFromName('More Supermarket - Kharghar') === 'Supermarket', 'a name without a trade word changes nothing');
  const queries = [];
  const fake = async q => { queries.push(q); return { provider: 'exa', results: queries.length === 1 ? [{ url: 'https://www.justdial.com/x', title: 'x' }] : [{ url: 'https://cakeoftheday.example/', title: 'Cake of The Day' }] }; };
  const w = await searchWebsite(fake, { business: 'Cake of The Day', city: 'Panvel', category: 'Restaurant / Food' });
  check(w?.url?.startsWith('https://cakeoftheday.example') && queries.length === 2 && /bakery/.test(queries[1]), 'nothing usable for the exact name: one more query with the trade from the name', queries);
  queries.length = 0;
  const skipped = await searchWebsite(async q => { queries.push(q); return { provider: 'exa', results: [{ url: 'https://old.cakeoftheday.example/', title: 'Cake of The Day' }] }; }, { business: 'Cake of The Day', city: 'Panvel' }, { skip: 'https://old.cakeoftheday.example/' });
  check(skipped === null, 'an address already found not to work is never picked again');
  const site = { state: 'VERIFIED_PRESENT', evidenceUrl: 'https://cakeoftheday.example/', detail: 'Cake of The Day' };
  check(identityCheck({ business: 'Cake of The Day', city: 'Panvel', website: site, about: '', mapListing: { linksWebsite: true } }).confidence === 'CONFIRMED', 'the name on the site plus its own map listing linking to it: confirmed without the city on the page');
  check(identityCheck({ business: 'Cake of The Day', city: 'Panvel', website: null, mapListing: { linksWebsite: false }, searchedHandle: 'cakeoftheday' }).confidence === 'LIKELY', 'no website, but a map listing and an Instagram account both with the name: likely');
  check(identityCheck({ business: 'Cake of The Day', city: 'Panvel', website: null, searchedHandle: 'cakeoftheday' }).confidence === 'UNCERTAIN', 'one signal alone is never enough');
}

console.log(`${passed} provider checks passed`);
