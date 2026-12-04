// Competitor discovery from free open map data (OpenStreetMap via Overpass). Fake network here; the real call is exercised by hand.
// Rules under test: only real named businesses, the client itself is left out, no website listed means "to confirm" (never "has no website"),
// an unmapped category or missing city is "requires confirmation", a failed lookup is "unable to verify" in plain words, and the query cannot be broken out of.
import { findCompetitors, categoryFilters, comparisonSignals, ENDPOINTS } from '../src/competitors.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const NOW = () => '2026-12-03T10:00:00.000Z';
const el = (id, tags) => ({ type: 'node', id, tags });
// One fake for both free services: the place lookup (Nominatim) answers with coordinates, the map query (Overpass) with elements.
const reply = (elements, geo = [{ lat: '18.5204', lon: '73.8567' }]) => async (url, init) => {
  if (String(url).includes('nominatim')) { reply.geo = { url: String(url), init }; return { ok: true, status: 200, json: async () => geo }; }
  reply.last = { url, init }; return { ok: true, status: 200, json: async () => ({ elements }) };
};
const base = { category: 'Dental clinic', city: 'Pune', ownName: 'Smile Clinic', now: NOW };

check(JSON.stringify(categoryFilters('Dental clinic')) === JSON.stringify(['amenity=dentist', 'healthcare=dentist']) && categoryFilters('Restaurant')[0] === 'amenity=restaurant' && categoryFilters('Quantum widgets') === null && categoryFilters(null) === null, 'a category maps to map tags; an unknown or empty one maps to nothing');

// ---- a normal lookup
let r = await findCompetitors({ ...base, fetchImpl: reply([
  el(1, { name: 'Smile Clinic', website: 'https://smile.example' }),                       // the client itself
  el(2, { name: 'Dixit Dental', website: 'https://www.dixit.example/', phone: '+91 20 0000 0120' }),
  el(3, { name: 'No Site Dental', phone: '+91 9000000006' }),
  el(4, { 'contact:website': 'http://alt.example', name: 'Alt Dental' }),
  el(5, {}),                                                                                   // unnamed: dropped
  el(6, { name: 'dixit dental', website: 'https://dup.example' }),                              // same name again: dropped
  el(7, { name: 'Bad Link Dental', website: 'javascript:alert(1)' }),                           // not a web address: treated as no website
]) });
check(r.state === 'VERIFIED_PRESENT' && r.items.length === 4, 'a lookup keeps real named businesses, without the client itself and without duplicates', r);
check(r.items.map(i => i.name).join('|') === 'Dixit Dental|Alt Dental|No Site Dental|Bad Link Dental', 'those with a website come first', r.items.map(i => i.name));
check(r.items[0].website === 'https://www.dixit.example/' && r.items[0].phone === '+91 20 0000 0120' && r.items[0].sourceUrl === 'https://www.openstreetmap.org/node/2', 'each competitor carries its website, phone and a source link', r.items[0]);
check(r.items[2].website === null && r.items[3].website === null, 'no website listed (or an unusable link) is null, to be confirmed', r.items);
check(r.source.provider === 'openstreetmap' && r.source.checkedAt === NOW() && /overpass/.test(r.source.url), 'the source is recorded');
const q = decodeURIComponent(String(reply.last.init.body).replace(/^data=/, '').replace(/\+/g, ' '));
check(reply.last.init.method === 'POST' && /"amenity"="dentist"/.test(q) && /around:8000,18\.5204,73\.8567/.test(q) && reply.last.init.headers['User-Agent'], 'the query names the category tags and searches within 8 km of the city, and identifies the worker', q);
check(/nominatim\.openstreetmap\.org\/search/.test(reply.geo.url) && /q=Pune(&|$)/.test(reply.geo.url) && reply.geo.init.headers['User-Agent'], 'the city is looked up once on the free place service, identifying the worker', reply.geo.url);

// ---- limit and ranking
const many = Array.from({ length: 30 }, (_, i) => el(100 + i, { name: `Clinic ${i}`, ...(i % 2 ? { website: `https://c${i}.example` } : {}) }));
r = await findCompetitors({ ...base, limit: 6, fetchImpl: reply(many) });
check(r.items.length === 6 && r.items.every(i => i.website), 'the list is cut to the limit, keeping those with a website', r.items.map(i => i.website));

// ---- cannot do / cannot find
r = await findCompetitors({ ...base, category: 'Quantum widgets', fetchImpl: reply([]) });
check(r.state === 'REQUIRES_CONFIRMATION' && r.items.length === 0 && /category/i.test(r.detail), 'an unmapped category asks the BA to confirm, and makes no request');
r = await findCompetitors({ ...base, city: '  ', fetchImpl: reply([]) });
check(r.state === 'REQUIRES_CONFIRMATION' && /city/i.test(r.detail), 'a missing city asks the BA to confirm');
r = await findCompetitors({ ...base, fetchImpl: reply([el(1, { name: 'Smile Clinic' })]) });
check(r.state === 'NO_VERIFIED_RESULT' && /does not mean/i.test(r.detail), 'nothing found says it proves nothing');
r = await findCompetitors({ ...base, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) });
check(r.state === 'UNABLE_TO_VERIFY' && /busy|try again/i.test(r.detail) && !/429|HTTP/.test(r.detail), 'a busy map service is Unable to verify in plain words', r);
r = await findCompetitors({ ...base, fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND overpass'); } });
check(r.state === 'UNABLE_TO_VERIFY' && !/ENOTFOUND|getaddrinfo/.test(r.detail), 'a network failure is Unable to verify without technical text', r);

// ---- the free map service is flaky: the next public server is tried when one fails, errors or answers without a result list
const geoOk = [{ lat: '18.5204', lon: '73.8567' }];
const tried = [];
const flaky = outcomes => async url => {
  if (String(url).includes('nominatim')) return { ok: true, status: 200, json: async () => geoOk };
  tried.push(url); const o = outcomes[tried.length - 1] ?? outcomes.at(-1);
  if (o === 'throw') throw new Error('socket hang up');
  if (o === 'bad') return { ok: true, status: 200, json: async () => ({ remark: 'runtime error: Query timed out' }) };
  return { ok: o === 'ok', status: o === 'ok' ? 200 : 502, json: async () => ({ elements: [el(9, { name: 'Late Dental', website: 'https://late.example' })] }) };
};
r = await findCompetitors({ ...base, fetchImpl: flaky(['502', 'bad', 'ok']) });
check(r.state === 'VERIFIED_PRESENT' && r.items[0].name === 'Late Dental' && tried.length === 3 && r.source.url === ENDPOINTS[2], 'a failing or empty answer moves on to the next server, and the one that answered is the source', { tried, src: r.source.url });
tried.length = 0;
r = await findCompetitors({ ...base, fetchImpl: flaky(['throw', 'ok']) });
check(r.state === 'VERIFIED_PRESENT' && tried.length === 2, 'a thrown network error also moves on');
tried.length = 0;
r = await findCompetitors({ ...base, fetchImpl: flaky(['502', 'bad', 'throw']) });
check(r.state === 'UNABLE_TO_VERIFY' && tried.length === ENDPOINTS.length && /busy|try again/i.test(r.detail) && !/502|socket/.test(r.detail), 'when every server fails the result is Unable to verify in plain words', r);

// ---- the city never reaches the map query; the place lookup cannot find it, or fails
reply.last = null;
await findCompetitors({ ...base, city: 'Pune"];out;(node["x"="', fetchImpl: reply([]) });
const q2 = decodeURIComponent(String(reply.last.init.body).replace(/^data=/, '').replace(/\+/g, ' '));
check(!/node\["x"|Pune|out;\(/.test(q2) && (q2.match(/around:/g) ?? []).length > 0 && (q2.match(/around:8000,18\.5204,73\.8567\)/g) ?? []).length === (q2.match(/around:/g) ?? []).length, 'quotes and brackets in the city cannot change the map query: only numbers from the place lookup reach it', q2);
check(!/["\]]/.test(reply.geo.url), 'the city is encoded in the place lookup address', reply.geo.url);
r = await findCompetitors({ ...base, fetchImpl: reply([], []) });
check(r.state === 'REQUIRES_CONFIRMATION' && /city/i.test(r.detail), 'a city the map cannot find asks the BA to check the spelling', r);
r = await findCompetitors({ ...base, fetchImpl: reply([], [{ lat: 'x', lon: '999' }]) });
check(r.state === 'REQUIRES_CONFIRMATION', 'nonsense coordinates are never used', r);

// ---- the map tags that say what a business sells travel with it (only these; nothing else from the map record)
r = await findCompetitors({ ...base, category: 'Saree shop', fetchImpl: reply([el(9, { name: 'Yeola Paithani', shop: 'clothes', clothes: 'sari', 'addr:suburb': 'Dadar', 'addr:city': 'Mumbai', 'contact:email': 'x@y.example', note: 'private note' })]) });
check(JSON.stringify(r.items[0].tags) === JSON.stringify({ shop: 'clothes', clothes: 'sari', 'addr:suburb': 'Dadar', 'addr:city': 'Mumbai' }), 'a listing keeps only the map tags that say what it sells and where', r.items[0]);

// ---- comparison signals from the website findings
const f = (key, state) => ({ key, state, evidenceUrl: null, detail: null, checkedAt: NOW() });
const s = comparisonSignals([f('website', 'VERIFIED_PRESENT'), f('booking', 'VERIFIED_PRESENT'), f('whatsapp', 'NOT_DETECTED'), f('chat', 'UNABLE_TO_VERIFY'), f('mobile', 'VERIFIED_PRESENT'), f('ecommerce', 'NOT_DETECTED')]);
check(JSON.stringify(s) === JSON.stringify({ website: 'VERIFIED_PRESENT', booking: 'VERIFIED_PRESENT', whatsapp: 'NOT_DETECTED', chat: 'UNABLE_TO_VERIFY', mobile: 'VERIFIED_PRESENT' }), 'only the comparison columns are kept from the findings', s);
check(JSON.stringify(comparisonSignals([])) === JSON.stringify({ website: 'REQUIRES_CONFIRMATION', booking: 'REQUIRES_CONFIRMATION', whatsapp: 'REQUIRES_CONFIRMATION', chat: 'REQUIRES_CONFIRMATION', mobile: 'REQUIRES_CONFIRMATION' }), 'with no findings every column is to confirm, never a gap');

console.log(`${passed} competitor checks passed`);
