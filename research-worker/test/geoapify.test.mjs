// The Geoapify fallback (src/geoapify.mjs), with a fake service: no network, no key used.
import { geoapifyNearby } from '../src/geoapify.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log(`ok - ${label}`); };
const geocode = { results: [{ lat: 19.03, lon: 73.07, city: 'Kharghar', rank: { confidence: 0.9 } }] };
const feature = (name, raw = {}) => ({ properties: { name, lat: 19.031, lon: 73.071, categories: ['healthcare.dentist'], datasource: { raw: { osm_type: 'n', osm_id: 7, ...raw } } } });
const calls = [];
const fake = async url => { calls.push(String(url)); return { ok: true, json: async () => (String(url).includes('/geocode/') ? geocode : { features: [feature('Smile Dental'), feature('Kharghar Dental Care', { website: 'https://kdc.example' }), feature('Smile  Dental')] }) }; };

check(geoapifyNearby('') === null && geoapifyNearby(undefined) === null, 'no key: no fallback at all');
const near = geoapifyNearby('test-key', { fetchImpl: fake });
let r = await near({ category: 'Dental clinic', city: 'Kharghar', ownName: 'Sabka Dentist' });
check(r?.length === 2 && r.some(x => x.website === 'https://kdc.example') && r.every(x => x.sourceUrl === 'https://www.openstreetmap.org/node/7') && calls.length === 2, 'a geocode and one places call; duplicates merged, OpenStreetMap source kept', r);
r = await near({ category: 'Dental clinic', city: 'Kharghar', ownName: 'Sabka Dentist' });
check(r?.length === 2 && calls.length === 3, 'the same trade around the same point comes from the cache (only the geocode is asked again)', calls.length);
calls.length = 0;
check(await near({ category: 'Fitness', city: 'Kharghar', ownName: 'X' }) === null && calls.length === 0, 'a trade without verified map categories is not guessed: no request');

let n = 0;
const counting = geoapifyNearby('k', { fetchImpl: async url => { n++; return fake(url); }, nowMs: () => Date.parse('2026-12-04T10:00:00Z') });
for (let i = 0; i < 400; i++) await counting({ category: 'Dental clinic', city: `Area ${i}`, ownName: 'X' });
check(n <= 500, 'never more than the daily credit cap in one day', n);

console.log(`${passed} geoapify checks passed`);
