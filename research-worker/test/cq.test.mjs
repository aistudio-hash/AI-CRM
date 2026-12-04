// The Customer Qualification research rules, reused here (see vendor/cq-provenance.json). Everything is offline: saved search answers and hand-made map data, no paid call.
// Rules under test: the vendored engine is byte-identical to the one it was copied from; its saved-fixture replays give CQ's own answers; a map listing is judged by the same
// gates as a CQ rival (shoe shop is not a clothing competitor, a chain is a reference, an unknown niche is rejected with a reason); other trades keep the map's own category.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { businessTypeOf, cqJob, rivalFromMap, screenCompetitors, parseReviews, identityCheck, ENGINE } from '../src/cq.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const here = rel => fileURLToPath(new URL(rel, import.meta.url));
const NOW = '2026-10-30T08:00:00.000Z';

// ---- the copy is the original
const prov = JSON.parse(readFileSync(here('../vendor/cq-provenance.json'), 'utf8'));
const sha = p => createHash('sha256').update(readFileSync(p)).digest('hex');
check(sha(here('../vendor/cq-engine.mjs')) === prov.sha256 && /^[0-9a-f]{40}$/.test(prov.commit) && /Customer_qualification/.test(prov.source), 'the vendored engine matches its recorded hash and names its source commit');
const clone = prov.localClone;
if (existsSync(clone)) check(sha(clone) === prov.sha256, 'the local Customer Qualification clone still has the same engine (otherwise re-sync on purpose)');

// ---- nothing paid is reachable from the adapter
const adapter = readFileSync(here('../src/cq.mjs'), 'utf8');
check(!/fetch\(|anthropic|perplexity|gemini|geoapify|googleapis/i.test(adapter.replace(/\/\/.*$/gm, '')), 'the adapter makes no network call and names no paid service');

// ---- business type from the category on the lead
check(businessTypeOf('Saree shop') === 'fashion' && businessTypeOf('Boutique') === 'fashion' && businessTypeOf('Clothing store') === 'fashion', 'clothing words give the fashion trade');
check(businessTypeOf('Dental clinic') === 'clinic' && businessTypeOf('Restaurant') === 'food' && businessTypeOf('Jewellery shop') === 'jewellery', 'other trades map to their CQ trade');
check(businessTypeOf('Quantum widgets') === '' && businessTypeOf('') === '' && businessTypeOf(null) === '', 'an unknown or empty category gives no trade');

// ---- the lead as a CQ job
const lead = { business: 'Shejari', category: 'Saree shop', city: 'Dadar, Mumbai' };
const job = cqJob(lead);
check(job.businessName === 'Shejari' && job.city === 'Dadar, Mumbai' && job.businessType === 'fashion' && job.language === 'en' && Array.isArray(job.businessModel), 'cqJob maps the CRM lead to the engine job', job);

// ---- a map listing as a CQ rival: its tags are its words, the city is its place
const osm = (id, name, tags, website) => ({ name, website: website ?? null, phone: null, sourceUrl: `https://www.openstreetmap.org/node/${id}`, tags });
const r1 = rivalFromMap(osm(1, 'Yeola Paithani', { shop: 'clothes', clothes: 'sari', 'addr:suburb': 'Dadar' }), lead);
check(/saree/.test(r1.docs[0].text) && /Dadar/.test(r1.where) && /Mumbai/.test(r1.where) && r1.sourceUrl.endsWith('/node/1'), 'tags become words the niche rules read, and the lead city is the place', r1);

// ---- competitor screening: the CQ gates on map data
const items = [
  osm(1, 'Yeola Paithani', { shop: 'clothes', clothes: 'sari' }),
  osm(2, 'Metro Shoes', { shop: 'shoes' }),
  osm(3, 'Manyavar', { shop: 'clothes', clothes: 'men' }),
  osm(4, 'Pooja Collection', { shop: 'clothes' }),
  osm(5, 'Raj Footwear', { shop: 'clothes' }),
];
const screened = screenCompetitors({ lead, about: 'Paithani silk sarees and banarasi, bridal collection', items });
const names = l => l.map(x => x.name);
check(screened.applicable === true && screened.ownNiche.primaryNiche === 'sarees', 'the client\'s own niche is read from its category and website words', screened.ownNiche);
check(JSON.stringify(names(screened.direct)) === JSON.stringify(['Yeola Paithani']), 'a saree shop is a direct competitor', names(screened.direct));
check(names(screened.national).includes('Manyavar') && names(screened.national).includes('Metro Shoes') && !names(screened.direct).includes('Metro Shoes'), 'a chain is a reference, never a local competitor');
const rej = Object.fromEntries(screened.rejected.map(x => [x.name, x.code]));
check(rej['Raj Footwear'] === 'niche_unknown' && rej['Pooja Collection'] === 'niche_unknown', 'a shoe shop and a shop whose goods are unknown are rejected with a reason, never shown as competitors', rej);
check(screened.rejected.every(x => x.reason && x.sourceUrl), 'every rejection keeps its reason and its source');

// a listing whose own website says what it sells is judged on those words (its own pages weigh more than map tags)
const withSite = [...items, { ...osm(6, 'Pooja Collection Two', { shop: 'clothes' }, 'https://pooja2.example/'), about: 'Paithani silk sarees, banarasi and bridal collection' }, { ...osm(7, 'Raj Footwear Two', { shop: 'clothes' }, 'https://raj2.example/'), about: 'Footwear and shoes for men, women and kids' }];
const viaSite = screenCompetitors({ lead, about: 'Paithani silk sarees and banarasi, bridal collection', items: withSite });
check(names(viaSite.direct).includes('Pooja Collection Two') && !names(viaSite.direct).includes('Raj Footwear Two'), 'a business whose website shows sarees is a direct competitor, one whose website shows footwear is not', { direct: names(viaSite.direct), rejected: viaSite.rejected.map(x => [x.name, x.code]) });
check(viaSite.rejected.find(x => x.name === 'Raj Footwear Two')?.code === 'niche_mismatch', 'and it is rejected for what it sells, not for being unknown', viaSite.rejected);

const noNiche = screenCompetitors({ lead: { ...lead, category: 'Clothing store' }, about: '', items });
check(noNiche.direct.length === 0, 'when the client\'s own niche cannot be shown, nobody is called a direct competitor', names(noNiche.direct));

const dental = screenCompetitors({ lead: { business: 'Smile', category: 'Dental clinic', city: 'Pune' }, about: '', items: items.slice(0, 2) });
check(dental.applicable === false && dental.direct.length === 2 && /map's own category/.test(dental.note), 'a trade without a word list keeps the map category and says so');

check(screenCompetitors({ lead, about: '', items: [] }).direct.length === 0, 'no listings gives no competitors and no error');

// ---- ratings and review counts: parsed the way CQ parses them
const z = parseReviews('4.5 728 Dining Ratings 4.1 6,323 Delivery Ratings');
check(z.rating === 4.5 && z.reviews === 728 && z.ratingType === 'dining', 'a Zomato dining pair keeps its label', z);
const j = parseReviews('Rated 4.3 stars from 1,204 reviews on Justdial');
check(j.rating === 4.3 && j.reviews === 1204, 'a comma review count is read as a whole number', j);
check(parseReviews('no numbers here').rating === null && parseReviews(null).reviews === null, 'text without a rating gives nothing, not a guess');

// ---- replays of saved Customer Qualification runs (no search, no Claude)
const fx = n => JSON.parse(readFileSync(here(`./fixtures/cq/${n}`), 'utf8'));
const base = { jobId: 'J', city: 'Pune', website: '', instagram: '', businessType: 'food', language: 'en', answers: {}, businessModel: [], category: '' };
const KAYANI = { ...base, businessName: 'Kayani Bakery' };
const kayani = ENGINE.collect(KAYANI, ENGINE.parseSearchResponse({ statusCode: 200, body: fx('kayani-search.json') }, KAYANI, NOW), NOW);
const zomato = kayani.structured.own.find(l => l.platform === 'Zomato');
check(zomato.rating === 4.6 && zomato.reviews === 65300 && zomato.branch === 'East Street', 'Kayani replay: the Zomato rating, count and branch are what CQ reports');
check(kayani.job.website === 'https://www.kayanibakerypune.com/' && !kayani.structured.own.some(l => l.platform === 'Google'), 'Kayani replay: the website is found and another bakery\'s Google rating is refused');
check(JSON.stringify(names(kayani.structured.competitors)) === JSON.stringify(['City Bakery', 'Pune Baking Company']), 'Kayani replay: the same two competitors');
const CHITALE = { ...base, businessName: 'Chitale Bandhu Mithaiwale', language: 'hinglish' };
const chitale = ENGINE.collect(CHITALE, ENGINE.parseSearchResponse({ statusCode: 200, body: fx('chitale-search.json') }, CHITALE, NOW), NOW);
check(chitale.job.website === 'https://www.chitalebandhu.in/', 'Chitale replay: the website is found');

// ---- before and after, on real data: the open-map listings the worker found for a saree shop in Pune on 4 Dec 2026 (public data, phone numbers removed)
const osmPune = fx('osm-pune-saree.json');
const unscreened = osmPune.items.slice(0, 6).map(i => i.name);   // what the worker listed as competitors before the niche rules: the first six listings with a website
const sareeShop = { business: 'Shejari', category: 'Saree shop', city: 'Pune' };
const afterScreen = screenCompetitors({ lead: sareeShop, about: 'Paithani silk sarees and banarasi', items: osmPune.items });
check(['Manyavar', 'Cocoons', 'Globus'].every(n => unscreened.includes(n)), 'before: a menswear chain, a childrens shop and a department store were all listed as competitors of a saree shop', unscreened);
check(afterScreen.direct.length === 0 && unscreened.every(n => !names(afterScreen.direct).includes(n) && !names(afterScreen.adjacent).includes(n)), 'after: none of them is a competitor; nothing is invented to fill the list', { direct: names(afterScreen.direct), adjacent: names(afterScreen.adjacent) });
check(afterScreen.rejected.length >= 15 && afterScreen.rejected.every(x => x.code === 'niche_unknown' && x.reason && x.sourceUrl.startsWith('https://www.openstreetmap.org/')), 'after: the listings whose goods the map does not show are kept apart with their reason and map source', afterScreen.rejected.length);
check(names(afterScreen.national).every(n => ['Allen Solly', 'Fabindia'].includes(n)) && names(afterScreen.national).length === 2, 'after: big chains are references only (the engine shows at most two)', names(afterScreen.national));

// ---- the same fixtures through the original engine give the same answers
if (existsSync(clone)) {
  const orig = await import(pathToFileURL(clone).href);
  const again = orig.collect(KAYANI, orig.parseSearchResponse({ statusCode: 200, body: fx('kayani-search.json') }, KAYANI, NOW), NOW);
  check(JSON.stringify(again.structured) === JSON.stringify(kayani.structured) && JSON.stringify(again.job) === JSON.stringify(kayani.job), 'the vendored and the original engine give identical Kayani results');
  const o2 = orig.collect(CHITALE, orig.parseSearchResponse({ statusCode: 200, body: fx('chitale-search.json') }, CHITALE, NOW), NOW);
  check(JSON.stringify(o2.structured) === JSON.stringify(chitale.structured), 'the vendored and the original engine give identical Chitale results');
}

// ---- identity: is the website this business?
{
  const site = title => ({ state: 'VERIFIED_PRESENT', detail: `Loaded: ${title}` });
  const both = identityCheck({ business: 'Smile Dental Clinic', city: 'Pune', website: site('Smile Dental Clinic'), about: 'Kothrud, Pune', instagramHandle: 'smiledental' });
  check(both.confidence === 'CONFIRMED' && both.evidence.length === 3, 'name and city on the website confirm the business; the linked Instagram is named as evidence', both);
  check(identityCheck({ business: 'Smile Dental Clinic', city: 'Pune', website: site('Smile Dental'), about: '' }).confidence === 'LIKELY', 'a brand that drops a word is still the name; without the city it is only likely');
  const other = identityCheck({ business: 'Kayani Bakery', city: 'Pune', website: site('Welcome to Python.org'), about: 'The official home of the Python Programming Language' });
  check(other.confidence === 'UNCERTAIN' && /may be another business/.test(other.evidence[0]), 'a website without the business name is uncertain and says why', other);
  check(identityCheck({ business: 'X', city: null, website: { state: 'UNABLE_TO_VERIFY' } }).confidence === 'UNCERTAIN', 'no readable website: uncertain, never confirmed');
  check(identityCheck({ business: 'Chitale Sweets', city: 'Pune', website: site('Best sweets'), about: 'Shop in Pune' }).confidence === 'UNCERTAIN', 'the trade word and the city alone never confirm a business');
}
console.log(`${passed} checks passed`);
