// Business discovery from the free map (src/discover.mjs), with a fake map service: no network.
import { findBusiness } from '../src/discover.mjs';
import { pacing } from '../src/competitors.mjs';
pacing.ms = 0;

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log(`ok - ${label}`); };
const answer = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });
const hit = (name, extratags = {}) => ({ name, display_name: `${name}, East Street, Pune`, osm_type: 'node', osm_id: 42, category: 'shop', type: 'bakery', extratags });

let r = await findBusiness({ business: 'Chitale Bandhu', city: 'Pune' }, { fetchImpl: answer([hit('Chitale Bandhu', { website: 'http://www.chitalebandhu.in/', 'contact:instagram': 'https://www.instagram.com/chitalebandhu/', phone: '+91 0000000000' })]) });
check(r?.website === 'http://www.chitalebandhu.in/' && r.instagram === 'chitalebandhu' && r.sourceUrl === 'https://www.openstreetmap.org/node/42' && !JSON.stringify(r).includes('0000000000'), 'a listing with this name gives its website, Instagram and source, and no phone number', r);

r = await findBusiness({ business: 'Kayani Bakery', city: 'Pune' }, { fetchImpl: answer([hit('Kayani Bakery', { instagram: '@kayani.bakery' })]) });
check(r?.website === null && r.instagram === 'kayani.bakery' && /East Street/.test(r.address) && r.mapTag === 'shop=bakery', 'a listing without a website is still returned with its address; "@handle" becomes the handle', r);

r = await findBusiness({ business: 'Kayani Bakery', city: 'Pune' }, { fetchImpl: answer([hit('Royal Bakery', { website: 'https://royal.example' })]) });
check(r === null, 'a listing with another name is never used', r);

r = await findBusiness({ business: 'Kayani Bakery', city: 'Nagpur' }, { fetchImpl: answer([hit('Kayani Bakery', { website: 'https://kayani.example' })]) });
check(r === null, 'a listing of the same name in another city is never used', r);

r = await findBusiness({ business: 'Kayani Bakery', city: 'Pune' }, { fetchImpl: answer([hit('Kayani Bakery', { website: 'javascript:alert(1)' })]) });
check(r?.website === null, 'a website tag that is not a web address is dropped', r);

r = await findBusiness({ business: 'Kayani Bakery', city: 'Pune' }, { fetchImpl: answer({ error: 'busy' }, 503) });
check(r === null, 'a busy map service is "not found", never a guess');

let called = false;
r = await findBusiness({ business: 'Kayani Bakery', city: '' }, { fetchImpl: async () => { called = true; return answer([])(); } });
check(r === null && !called, 'no city on file: nothing is looked up');

console.log(`${passed} discovery checks passed`);
