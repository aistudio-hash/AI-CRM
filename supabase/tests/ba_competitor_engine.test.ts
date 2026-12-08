// BA competitor research in the n8n engine (n8n/ba-research/engine.mjs, the CRM copy): map radius steps, screening for every trade with
// confidence levels, the channel checks on competitor websites, and the import file kept in step with the engine. Saved data only:
// no network, no search, no Claude, no n8n run.
import { readFileSync } from 'node:fs';
// @ts-expect-error the engine is plain JavaScript (it runs inside n8n Code nodes)
import { AUDIT, COST, baIsSelf, costRecord, searchBudgetPlan, searchReserveInr, writerDecision, writerReserveInr, baSpecialtyOf, nearbyBands, nearbyCenterFromGeocode, nearbyGeocodePlan, nearbyPlacesPlan, runAudit, searchPrompts, selectBa } from '../../n8n/ba-research/engine.mjs';
// @ts-expect-error plain JavaScript build script
import { buildWorkflow } from '../../scripts/build-ba-research-workflow.mjs';

let passed = 0;
const check = (ok: boolean, label: string, extra?: unknown) => { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra, null, 1).slice(0, 1500)); process.exit(1); } passed++; console.log(`ok - ${label}`); };
const NOW = '2026-12-08T06:00:00.000Z';

// ---- radius: 2.5 km, then 5, then 8 km, only when too few
type Place = { name: string; distance: number | null; chain?: boolean; kinds?: string[]; sourceUrl?: string; website?: string; area?: string };
const place = (name: string, distance: number, extra: Partial<Place> = {}): Place => ({ name, distance, chain: false, kinds: [], sourceUrl: `https://www.openstreetmap.org/node/${distance}`, website: '', area: '', ...extra });
const near3 = nearbyBands([place('A', 400), place('B', 1200), place('C', 2400), place('D', 4000)]);
check(near3.length === 3 && near3.every((x: Place & { band: number }) => x.band === 2500), 'three independent places within 2.5 km: the search stays at 2.5 km', near3);
const wider = nearbyBands([place('A', 400), place('Chain', 900, { chain: true }), place('B', 2000), place('C', 4200), place('D', 7000)]);
check(wider.length === 4 && wider.some((x: Place) => x.name === 'C') && !wider.some((x: Place) => x.name === 'D'), 'too few within 2.5 km (a chain does not count): widened to 5 km, not 8', wider);
const widest = nearbyBands([place('A', 3000), place('B', 7900)]);
check(widest.length === 2 && widest[1].band === 8000, 'still too few at 5 km: widened to 8 km, without making up places', widest);
check(nearbyBands([]).length === 0, 'no places: an empty list');

// ---- specialisation
check(baSpecialtyOf('clinic', 'Smile Dental Care')?.id === 'dental' && baSpecialtyOf('clinic', 'Glow Skin and Hair Clinic')?.id === 'skin', 'clinics: dental and skin are told apart');
check(baSpecialtyOf('clinic', 'healthcare.dentist')?.id === 'dental', 'a map category counts as words (healthcare.dentist = dental)');
check(baSpecialtyOf('food', 'Cake of The Day')?.id === 'bakery' && baSpecialtyOf('food', 'Shree Mithaiwala Sweets')?.id === 'sweets', 'food: a bakery is not a sweet shop');
check(baSpecialtyOf('salon', 'The White Door Unisex Salon')?.group === baSpecialtyOf('salon', 'Glam Beauty Parlour')?.group, 'salons: a unisex salon and a beauty parlour compete for the same customers');
check(baSpecialtyOf('salon', 'Riya') === null, 'a name that says nothing: no specialisation (never guessed)');

// ---- screening, every trade
const cited = (id: string, name: string, text: string, extra: Record<string, unknown> = {}) => ({ id, name, branch: 'Kharghar', area: 'Kharghar', where: `${name} Kharghar Navi Mumbai ${text}`, docs: [{ text: `${name} ${text}`, source: 'own' }], category: 'clinics and doctors', website: '', platform: 'Justdial', rating: 4.5, reviews: 120, sourceUrl: `https://www.justdial.com/${id}`, evidenceIds: ['E1'], listings: [], ...extra });
const dentalJob = { businessName: 'Smile Dental Clinic', businessType: 'clinic', category: 'Dental clinic', city: 'Kharghar, Navi Mumbai', nearby: [
  place('Bright Teeth Dental', 900, { kinds: ['healthcare.dentist'], website: 'https://brightteeth.example' }),
  place('Sharma Clinic', 1500, { kinds: ['healthcare.clinic_or_praxis'] }),
  place('Pearl Dental Studio', 600, { kinds: ['healthcare.dentist'] })
] };
const sel = selectBa([
  cited('C1', 'Pearl Dental Studio', 'dental clinic teeth whitening'),
  cited('C2', 'Glow Skin Clinic', 'skin and hair clinic dermatology'),
  cited('C3', 'Apollo Clinic', 'multispeciality clinic')
], { primaryNiche: 'not_applicable' }, dentalJob, { ownSeen: true });
const names = (l: { name: string }[]) => l.map(x => x.name);
check(sel.direct.length <= 3 && sel.direct[0].name === 'Pearl Dental Studio' && sel.direct[0].ba.level === 'Confirmed', 'a cited dental clinic also on the map 600 m away is Confirmed and ranks first', sel.direct);
check(sel.direct[0].ba.distance === 600 && sel.direct[0].ba.evidence.some((e: string) => /600 m/.test(e)), 'its evidence says where it is');
check(names(sel.adjacent).includes('Glow Skin Clinic') && !names(sel.direct).includes('Glow Skin Clinic'), 'a skin clinic is "related", not a competitor of a dental clinic');
check(names(sel.national).includes('Apollo Clinic'), 'a national chain is kept apart');
const bright = sel.direct.find((c: { name: string }) => c.name === 'Bright Teeth Dental');
check(!!bright && bright.ba.level === 'Likely' && bright.website === 'https://brightteeth.example', 'a map dentist with no web page is kept as Likely (with its map website), not dropped', sel.direct);
check(!names(sel.direct).includes('Sharma Clinic') && sel.unverified.some((u: { name: string; level: string }) => u.name === 'Sharma Clinic' && u.level === 'Unverified'), 'a map clinic whose name and category say nothing: Unverified, listed but not compared');

// The White Door (salon, Mumbai): only map places, no cited page; never more than 3, never filled with unknowns
const salonJob = { businessName: 'The White Door', businessType: 'salon', category: 'Salon', city: 'Mumbai', nearby: [
  place('Looks Unisex Salon', 300, { kinds: ['service.beauty.hairdresser'] }), place('Glam Beauty Parlour', 500, { kinds: ['service.beauty'] }),
  place('Hair Studio 21', 700, { kinds: ['service.beauty.hairdresser'] }), place('Nails by Riya', 800, { kinds: ['service.beauty'] }),
  place('Ananya', 900, { kinds: ['service.beauty'] }), place('Body Spa', 1000, { kinds: ['service.beauty.spa'] }), place('Mehta', 1100, { kinds: ['service.beauty'] })
] };
const salon = selectBa([], { primaryNiche: 'not_applicable' }, salonJob, { ownSeen: true });
check(salon.direct.length === 3 && salon.direct.every((c: { ba: { level: string } }) => c.ba.level === 'Likely'), 'White Door: the 3 nearest same-kind salons become Likely competitors', salon.direct);
check(!names(salon.direct).includes('Body Spa'), 'a spa is not compared with a hair and beauty salon');
check(salon.unverified.some((u: { name: string }) => u.name === 'Ananya'), 'a map name that says nothing about the trade stays Unverified');
const few = selectBa([], { primaryNiche: 'not_applicable' }, { ...salonJob, nearby: [place('Ananya', 900, { kinds: ['service.beauty'] })] }, { ownSeen: true });
check(few.direct.length === 0 && few.unverified.length === 1, 'fewer genuine competitors: none forced into the list');

// ---- found by the live runs of 8 Dec 2026 (The White Door, Dr. Khanna's Dental Care, American Express Bakery)
const bakeryJob = { businessName: 'American Express Bakery', businessType: 'food', category: 'Restaurant / Food', city: 'Mumbai', nearby: [
  place('Butterfly High', 644, { kinds: ['catering.restaurant'] }), place('Cake Walk', 900, { kinds: ['commercial.food_and_drink.bakery'] })] };
const bakery = selectBa([], { primaryNiche: 'not_applicable' }, bakeryJob, { ownSeen: true });
check(bakery.ownSpecialty === 'Bakery / cakes' && names(bakery.direct).join() === 'Cake Walk', 'the CRM category "Restaurant / Food" does not make a bakery a restaurant: restaurants are not its competitors', bakery);
const khannaJob = { businessName: "Dr. Khanna's Dental Care", businessType: 'clinic', category: 'Healthcare', city: 'Mumbai', nearby: [] };
const khanna = selectBa([cited('C1', 'Dr.Khanna Dental Clinic', 'dental clinic')], { primaryNiche: 'not_applicable' }, khannaJob, { ownSeen: true });
check(khanna.direct.length === 0, 'the client written another way on a directory ("Dr.Khanna Dental Clinic") is not its own competitor', khanna.direct);
check(!baIsSelf(khannaJob, 'Pearl Dental Studio') && !baIsSelf({ ...khannaJob, businessName: 'Dental Care' }, 'Smile Dental Care'), 'other businesses, and a name made only of trade words, are never taken for the client');
const barber = selectBa([], { primaryNiche: 'not_applicable' }, { ...salonJob, nearby: [
  place('Hair Studio 21', 700, { kinds: ['service.beauty.hairdresser'] }), place('Glam Beauty Parlour', 800, { kinds: ['service.beauty'] }),
  place("Sarfarosh Men's Saloon", 900, { kinds: ['service.beauty.hairdresser'] }), place('Styloriaa Unisex Salon', 950, { kinds: ['service.beauty.hairdresser'] })] }, { ownSeen: true });
check(names(barber.direct).includes('Styloriaa Unisex Salon') && !names(barber.direct).includes("Sarfarosh Men's Saloon"), 'the best 3 map places are taken, not the first 3: a unisex salon before a men\'s barber', barber.direct);
const cityOnly = selectBa([cited('C1', 'Pearl Dental Studio', 'dental clinic', { branch: '', area: '', where: 'Pearl Dental Studio' })], { primaryNiche: 'not_applicable' }, { ...dentalJob, nearby: [place('Pearl Dental Studio', 600, { kinds: ['healthcare.dentist'], fromCity: true } as Partial<Place>)] }, { ownSeen: true });
check(cityOnly.direct[0].ba.level === 'Likely' && /from the city centre/.test(cityOnly.direct[0].ba.evidence.join(' ')), 'with only the city known, a distance is "from the city centre" and does not make a competitor Confirmed', cityOnly.direct[0].ba);
// paid test 5586: map places near the city centre were tied to same-trade salons on cited pages in other areas
const far = selectBa([
  cited('C1', 'Stylorria Unisex Salon', 'unisex salon', { branch: 'Malad West', area: 'Malad West', where: 'Stylorria Unisex Salon Malad West Mumbai' }),
  cited('C2', 'Welldone Hair Dressers', 'hair salon', { branch: 'Colaba', area: 'Colaba', where: 'Welldone Hair Dressers Colaba Mumbai' }),
  cited('C3', 'Styloria Unisex Salon', 'unisex salon', { branch: 'Borivali West', area: 'Borivali West', where: 'Styloria Unisex Salon Borivali Mumbai' })
], { primaryNiche: 'not_applicable' }, { ...salonJob, nearby: [place('Hair Dresser', 1473, { kinds: ['service.beauty.hairdresser'] }), place('Styloriaa Unisex Salon', 2248, { kinds: ['service.beauty.hairdresser'] }), place('S Salon', 2260, { kinds: ['service.beauty.hairdresser'] })] }, { ownSeen: true });
const cite = (n: string) => far.direct.find((c: { name: string }) => c.name === n);
check(['Stylorria Unisex Salon', 'Welldone Hair Dressers', 'Styloria Unisex Salon'].every(n => !cite(n) || (cite(n).ba.distance == null && !cite(n).ba.mapUrl)), 'a cited salon elsewhere is never given a map place of another name ("S Salon", the generic "Hair Dresser", "Styloriaa")', far.direct.map((c: { name: string; ba: unknown }) => [c.name, c.ba]));
const same = selectBa([cited('C1', 'Bright Teeth Dental Clinic', 'dental clinic')], { primaryNiche: 'not_applicable' }, dentalJob, { ownSeen: true });
check(same.direct.find((c: { name: string }) => c.name === 'Bright Teeth Dental Clinic')?.ba.distance === 900, 'the same distinctive name ("Bright Teeth") still finds its map place');
const dentalPlan = nearbyPlacesPlan({ ...khannaJob, location: { lat: 19.07, lng: 72.88 } }, null, {}, Date.parse(NOW));
check(/categories=healthcare\.dentist&/.test(dentalPlan.url), 'the map is asked for dentists for a dental clinic, not every clinic', dentalPlan.url);
check(/text=12%20Hill%20Road%2C%20Mumbai/.test(nearbyGeocodePlan({ ...khannaJob, address: '12 Hill Road' }).url), 'the CRM address centres the map on the client');
check(nearbyCenterFromGeocode({ city: 'Mumbai' }, { results: [{ lat: 19.07, lon: 72.87, result_type: 'city', city: 'Mumbai', rank: { confidence: 1 } }] })?.from === 'city', 'a point found for the city is marked as the city centre');

// ---- channel checks on a website (the audit already fetched the pages; these read the HTML only)
const words = 'We are a family dental clinic in Kharghar with ten years of experience. '.repeat(8);
const rich = `<html><head><title>Bright Teeth</title><meta name="viewport" content="width=device-width"><script src="https://embed.tawk.to/abc/default"></script><script src="https://checkout.razorpay.com/v1/checkout.js"></script></head><body><p>${words}</p>
  <a href="https://wa.me/919800000000">WhatsApp us</a><a href="https://www.fresha.com/book-now/bright-teeth">Book now</a><a href="https://www.instagram.com/brightteeth/">Instagram</a><a href="https://maps.app.goo.gl/abc123">Find us</a></body></html>`;
const plain = `<html><head><title>Plain</title><meta name="viewport" content="width=device-width"></head><body><p>${words}</p><a href="tel:+919800000000">Call</a></body></html>`;
const thin = `<html><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>`;
const audit = (html: string) => runAudit({ id: 'C1', name: 'Bright Teeth', siteUrl: 'https://brightteeth.example/' }, { home: { statusCode: 200, body: html }, robots: { statusCode: 404, body: '' } }, NOW);
const st = (a: { checks: { id: string; status: string }[] }, id: string) => a.checks.find(c => c.id === id)?.status;
const a1 = audit(rich);
check(['channel.whatsapp', 'channel.chat', 'channel.shop', 'channel.booking', 'link.instagram', 'link.google'].every(id => st(a1, id) === 'PASS'), 'WhatsApp, chat widget, payments, booking, Instagram and Google links are seen', a1.checks.filter((c: { id: string }) => /^(channel|link)\./.test(c.id)));
check(a1.checks.find((c: { id: string }) => c.id === 'channel.booking').sourceUrl === 'https://brightteeth.example/', 'each check keeps the page it was seen on');
const a2 = audit(plain);
check(st(a2, 'channel.whatsapp') === 'NOT_FOUND' && st(a2, 'channel.chat') === 'NOT_FOUND', 'a readable page without them: not found (on the pages read)');
const a3 = audit(thin);
check(st(a3, 'channel.whatsapp') === 'NOT_AVAILABLE' && st(a3, 'channel.booking') === 'NOT_AVAILABLE', 'a page built by JavaScript proves nothing is missing: not available');
check(AUDIT.limits.maxAccepted === 3, 'all three competitor websites are audited');

// ---- the search question: a third competitor search only when the first two are not enough
const rivalQ = searchPrompts({ businessName: 'The White Door', businessType: 'salon', city: 'Mumbai', nearby: salonJob.nearby }, { own: 2, rival: 3 }).find((q: { role: string }) => q.role === 'rival');
check(rivalQ.maxUses === 3 && /3\. ONLY IF searches 1 and 2/.test(rivalQ.prompt) && /OTHERWISE do not search again/.test(rivalQ.prompt), 'the rival question allows a 3rd search only under its condition');
check(/Google Maps listing \(rating and number of reviews\)/.test(rivalQ.prompt) && /followers, posts/.test(rivalQ.prompt), 'it asks for each rival\'s Google listing and Instagram, cited');

// ---- the Rs 5 budget (8 Dec 2026): every paid call is reserved before it runs
type Plan = { own: number; rival: number; reservedInr: number };
const withSite: Plan = searchBudgetPlan({ businessName: 'The White Door', website: 'https://thewhitedoor.in' });
const noSite: Plan = searchBudgetPlan({ businessName: 'Sweet County' });
check(withSite.own === 1 && withSite.own + withSite.rival <= 4 && withSite.rival >= 2, 'website known: 1 search for the client, the rest for competitors, at most 4', withSite);
check(noSite.own === 2 && noSite.rival === 2, 'no website: 2 searches each', noSite);
for (const p of [withSite, noSite]) check(p.reservedInr <= COST.budgetInr && p.own >= 1 && p.rival >= 1, 'the reservation (searches, their tokens and the writer) fits Rs 5 and no question gets 0 searches', p);
check(Math.abs(searchReserveInr(1) - (0.01 + (23000 * 0.1 + 2500 * 0.5) / 1e6) * 90) < 1e-9, 'a search is reserved with its fee, 20,000 input tokens and the whole max_tokens, at Rs 90 = $1');
const qs = searchPrompts({ businessName: 'The White Door', businessType: 'salon', city: 'Mumbai', nearby: salonJob.nearby }, { own: 1, rival: 2 });
const ownQ = qs.find((q: { role: string }) => q.role === 'own'), rival2 = qs.find((q: { role: string }) => q.role === 'rival');
check(ownQ.maxUses === 1 && !/2. ONLY IF/.test(ownQ.prompt) && /at most 1 search /.test(ownQ.prompt), 'own question with 1 search: no second try offered', ownQ.prompt.slice(0, 200));
check(rival2.maxUses === 2 && !/3. ONLY IF/.test(rival2.prompt) && /^2. /m.test(rival2.prompt) && qs.every((q: { maxTokens: number }) => q.maxTokens === COST.searchMaxOut), 'rival question with 2 searches: no third offered, output capped');
const brief = { system: 'x'.repeat(6000), user: 'y'.repeat(15000) };
const cheap = writerDecision(brief, { searches: 3, inputTokens: 50000, outputTokens: 2500 });
const dear = writerDecision(brief, { searches: 4, inputTokens: 140000, outputTokens: 5000 });
check(cheap.local === false && cheap.model === 'claude-haiku-5-5' && cheap.maxTokens === COST.writerMaxOut, 'searches within budget: Haiku writes the report', cheap.budget);
check(dear.local === true && dear.budget.writer === 'template', 'searches cost too much: no writer call, the report comes from templates', dear.budget);
check(writerReserveInr(60000) > writerReserveInr(0), 'a longer brief reserves more for the writer');
const cr = costRecord(withSite, { searches: 3, inputTokens: 50000, outputTokens: 2500 }, { input_tokens: 4000, output_tokens: 2000, cache_creation_input_tokens: 1600 }, 'claude-haiku-5-5');
check(cr.searches === 3 && cr.search.searchInr === 2.7 && cr.writing && cr.writing.outputTokens === 2000 && Math.abs(cr.totalInr - (2.7 + cr.search.readingInr + cr.writing.inr)) <= 0.02 && cr.estimate === true && cr.withinBudget, 'the cost record: searches, tokens and Rs per stage', cr);
check(costRecord(withSite, {}, null, 'template (budget)').writing === null, 'no writer call: no writing cost');
const wfNodes = JSON.parse(readFileSync('docs/n8n/amuwa-crm-ba-business-research.workflow.json', 'utf8'));
const body = (n: string) => wfNodes.nodes.find((x: { name: string }) => x.name === n).parameters.jsonBody as string;
check(body('Claude: search the web').includes('max_uses: $json.maxUses,') && body('Claude: search the web').includes('max_tokens: $json.maxTokens'), 'the search call takes its limits from the plan (no "|| 3")');
check(body('Claude: write the report').includes('model: $json.model, max_tokens: $json.maxTokens') && !/fallbacks/.test(body('Claude: write the report')) && !/fallbacks/.test(body('Claude: write the report')), 'the writer call takes model and max_tokens from the guard; no fallback model');
check(JSON.stringify(wfNodes.connections['Build the brief']).includes('Budget allows the writer?') && wfNodes.connections['Budget allows the writer?'].main[1][0].node === 'Check the report', 'over budget, the writer is skipped');

// ---- the n8n import file is the engine's output (run node scripts/build-ba-research-workflow.mjs after changing the engine)
const wfText = readFileSync('docs/n8n/amuwa-crm-ba-business-research.workflow.json', 'utf8');
check(buildWorkflow(wfText, readFileSync('n8n/ba-research/engine.mjs', 'utf8')) === wfText, 'the workflow import file matches the engine');
check(/channel.booking/.test(JSON.parse(wfText).nodes.find((n: { name: string }) => n.name === 'Audit the sites').parameters.jsCode), 'the audit node carries the channel checks');

console.log(`BA COMPETITOR ENGINE CHECKS PASSED (${passed})`);
