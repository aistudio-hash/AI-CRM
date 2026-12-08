/**
 * BA "Personalized Business Journey Video" prompt (src/lib/baVideoPrompt.ts): written by a fixed template from the stored report only. Hinglish by default,
 * 8 scenes in the agreed content balance, verified facts with their sources, "not detected" as an opportunity, only selected competitors named, 2-3 products
 * from the report's recommendations, the anti-fabrication rules, and a different "changing landscape" for each trade. No network, no paid call.
 */
import { buildVideoPrompt, defaultVideoSettings, industryOf, sceneTimes, videoOptions } from '../../src/lib/baVideoPrompt';
import type { BaResearchReport, ResearchCompetitor, ResearchFinding, ResearchRecommendation } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : typeof extra === 'string' ? extra.slice(0, 3000) : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

const NOW = '2026-12-08T10:00:00.000Z';
const f = (key: ResearchFinding['key'], state: ResearchFinding['state'], detail: string | null = null, url: string | null = 'https://thewhitedoor.in/'): ResearchFinding => ({ key, state, evidenceUrl: url, detail, checkedAt: NOW });
const rec = (over: Partial<ResearchRecommendation> = {}): ResearchRecommendation => ({
  findingKey: 'booking', finding: 'No online booking was seen.', evidenceUrl: 'https://thewhitedoor.in/', problem: 'Clients must call to book.', serviceCode: 'APPOINTO', serviceName: 'Appointo',
  why: 'A booking page takes appointments at any hour.', benefit: 'Fewer missed bookings.', discoveryQuestion: 'How do clients book today?', demoFeature: 'Client picks a slot, gets a WhatsApp confirmation, the salon sees it in the calendar.',
  confidence: 'HIGH', priority: 'HIGH', ...over
});
const rival = (name: string, confidence: ResearchCompetitor['confidence'], over: Partial<ResearchCompetitor> = {}): ResearchCompetitor => ({
  name, website: null, phone: null, sourceUrl: `https://www.justdial.com/${name.replace(/\s/g, '-')}`, relevance: 'direct', confidence, confidenceEvidence: ['Same specialisation, named on a cited page.'],
  signals: { website: 'VERIFIED_PRESENT', booking: 'VERIFIED_PRESENT', whatsapp: 'REQUIRES_CONFIRMATION', chat: 'REQUIRES_CONFIRMATION', mobile: 'REQUIRES_CONFIRMATION' }, checkedAt: NOW, ...over
});
const report = (over: Partial<BaResearchReport> = {}): BaResearchReport => ({
  business: { name: 'The White Door', category: 'Beauty / Salon', city: 'Mumbai', website: 'https://thewhitedoor.in' },
  findings: [f('website', 'VERIFIED_PRESENT', 'Website opened and read by the research.'), f('instagram', 'VERIFIED_PRESENT', '@thewhitedoor, 12.4K followers (linked from the client\'s website).', 'https://www.instagram.com/thewhitedoor/'),
    f('booking', 'NOT_DETECTED', 'Not seen on the pages read.'), f('chat', 'UNABLE_TO_VERIFY'), f('google_listing', 'REQUIRES_CONFIRMATION', null, null)],
  recommendations: [rec(), rec({ findingKey: 'chat', serviceCode: 'AI_CALLING', serviceName: 'AI Calling', priority: 'MEDIUM', problem: 'Calls missed when busy.' }), rec({ findingKey: 'instagram', serviceCode: 'SOCIAL_MEDIA_MANAGEMENT', serviceName: 'Social Media Management', priority: 'LOW' }), rec({ serviceCode: 'GBP_MANAGEMENT', serviceName: 'Google Business Profile', priority: 'LOW' })],
  toConfirm: ['chat', 'google_listing'], sources: [],
  competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [rival('Styloriaa Unisex Salon', 'CONFIRMED'), rival('S Salon', 'LIKELY'), rival('Map Only Place', 'UNVERIFIED')] },
  summary: { headline: '', text: '', researchedWith: 'n8n', strengths: [{ title: 'Bridal makeup', detail: 'Its website shows bridal packages.', sourceUrl: 'https://thewhitedoor.in/bridal' }, { title: 'Unsourced claim', detail: 'Popular in Bandra.', sourceUrl: null }], opportunities: [], unknowns: [],
    ratings: [{ site: 'Justdial', rating: 4.6, reviews: 210, sourceUrl: 'https://www.justdial.com/white-door', checkedOn: '2026-12-08', branch: null }] },
  ...over
});

const r = report();
const s = defaultVideoSettings(r);
const text = buildVideoPrompt(r, s);

check(s.language === 'hinglish' && s.durationSec === 100 && s.style === 'cinematic' && s.voice === 'female' && s.setting === 'workplace', 'defaults: Hinglish, 100 seconds, cinematic, warm female voice, inside a business like theirs');
for (const h of ['TITLE:', 'BUSINESS:', 'LANGUAGE: Hinglish', 'DURATION:', 'STYLE: Cinematic Business Journey', 'SETTING: Inside a salon like theirs', 'AUDIENCE:', 'NARRATIVE:', 'SCENES', 'VERIFIED FINDINGS', 'COMPETITOR COMPARISON', 'AMUWA SOLUTIONS', 'CALL TO ACTION:', 'SOURCE REFERENCES', 'RULES', 'BRANDING: Minimal'])
  check(text.includes(h), `the prompt has ${h}`, text);
check((text.match(/^Scene \d: /gm) ?? []).length === 8 && ['Every Business Has a Story', 'Your Business Today', 'The Changing Landscape', 'What Our Research Reveals', 'Competitors and Opportunities', 'Imagine Tomorrow', 'Relevant Solutions by Amuwa', 'Your Next Chapter'].every(t => text.includes(t)), 'eight scenes in order');
const t100 = sceneTimes(100);
check(t100[7][1] === 100 && t100[0][1] - t100[0][0] + t100[1][1] - t100[1][0] === 40 && t100[7][1] - t100[7][0] === 5 && t100.every(([a, b], i) => i === 0 || a === t100[i - 1][1]), 'scene times follow the content balance (40% journey, 5% close) and add up', t100);
check(sceneTimes(120)[7][1] === 120 && buildVideoPrompt(r, { ...s, durationSec: 120 }).includes('DURATION: 120 seconds'), 'the duration is editable');
check(/Aaj The White Door|Har business ki ek kahani hoti hai/.test(text), 'Hinglish voiceover by default');
check(text.includes('@thewhitedoor, 12.4K followers') && text.includes('[source: https://www.instagram.com/thewhitedoor/]') && text.includes('Justdial rating: 4.6 / 5 from 210 reviews'), 'verified facts and cited ratings come with their source');
check(!text.includes('Popular in Bandra'), 'a strength without a source is not used');
check(text.includes('Online appointment booking: Not seen on the pages the research read') && !/lacks? (online )?booking|does not have/i.test(text.split('RULES')[0]), 'not detected is an opportunity, never "lacks"');
check(!/chat/i.test(text.split('OPPORTUNITIES')[1].split('COMPETITOR')[0]) && !text.includes('Google listing:'), 'unchecked items (chat, Google listing to confirm) are not stated at all');
check(text.includes('Styloriaa Unisex Salon') && !text.includes('S Salon') && !text.includes('Map Only Place'), 'only Confirmed competitors are named by default');
const withLikely = buildVideoPrompt(r, { ...s, competitors: [...s.competitors, 'rival:S Salon'] });
check(withLikely.includes('S Salon (likely)'), 'the BA may add a Likely competitor, marked as such');
check(text.includes('- Appointo') && text.includes('- AI Calling') && text.includes('- Social Media Management') && !text.includes('- Google Business Profile') && text.includes('How it works (show as a simple workflow): Client picks a slot'), 'the top 3 recommended products, each with why, problem, workflow and value');
for (const rule of ['Never invent history', 'Never promise or guarantee', 'No testimonials', 'illustrative', 'No phone numbers'])
  check(text.includes(rule), `the anti-fabrication rule "${rule}" is in the prompt`);
check(buildVideoPrompt(r, s) === text, 'the same report and settings give the same prompt');

// languages: changing the language only changes the text (no research), English drafts in English, other languages get an instruction
const en = buildVideoPrompt(r, { ...s, language: 'english' });
check(en.includes('LANGUAGE: English') && en.includes('Every business has a story') && !en.includes('kahani'), 'English voiceover in English');
const mr = buildVideoPrompt(r, { ...s, language: 'marathi' });
check(mr.includes('LANGUAGE: Marathi') && mr.includes('Write every voiceover line and on-screen text in Marathi'), 'Marathi: an instruction to write the voiceover in Marathi from the draft');
check(buildVideoPrompt(r, { ...s, language: 'other', customLanguage: 'Tamil' }).includes('LANGUAGE: Tamil'), 'a custom language');
check(buildVideoPrompt(r, { ...s, requirements: 'Show the sea face.' }).includes('Show the sea face.'), 'anything the BA adds is passed on');
check(buildVideoPrompt(r, { ...s, style: 'premium' }).includes('STYLE: Premium and elegant') && buildVideoPrompt(r, { ...s, voice: 'male' }).includes('VOICEOVER: Warm, calm male narrator'), 'the style and narrator dropdowns change the prompt');
const street = buildVideoPrompt(r, { ...s, setting: 'city' });
check(street.includes('SETTING: Streets and shopfronts of Mumbai') && street.split('Scene 2')[0].includes('the streets and shopfronts of Mumbai'), 'the setting dropdown is worded for the client city and changes the scenes', street.split('Scene 2')[0]);

// personal: the business by name, with what the research verified (its cited rating, its Instagram handle, a cited strength), never a generic line
const scene = (t: string, n: number) => t.split(`Scene ${n}:`)[1].split(`Scene ${n + 1}:`)[0];
check(scene(text, 1).includes('The White Door ki khaasiyat: Bridal makeup'), 'the opening names the business and its cited strength', scene(text, 1));
check(scene(text, 2).includes('Justdial par 4.6 star, 210 reviews ke saath') && scene(text, 2).includes('Instagram par @thewhitedoor') && scene(text, 2).includes('4.6★ · Justdial'), 'scene 2 says the cited rating and the Instagram handle', scene(text, 2));
check(scene(text, 6).includes('kal The White Door mein') && scene(text, 6).includes('appointments online book hon'), 'tomorrow is described with the chosen products, for this business by name', scene(text, 6));
check(scene(text, 7).includes('The White Door ke liye Amuwa ke') && scene(text, 8).includes('The White Door: aapka agla chapter'), 'the products and the close are addressed to the business');
check(text.includes('BRANDING: Minimal') && !/BRANDING: Moderate/.test(text), 'branding is always minimal');

// each trade gets its own changing-landscape scene
const scene3 = (cat: string) => buildVideoPrompt(report({ business: { name: 'X', category: cat, city: 'Pune' } }), s).split('Scene 3')[1].split('Scene 4')[0];
const trades = ['Beauty / Salon', 'Dental clinic', 'Bakery', 'Real estate agent', 'Hardware store'];
check(new Set(trades.map(c => industryOf(report({ business: { name: 'X', category: c, city: 'Pune' } })))).size === 5, 'five trades are told apart');
check(new Set(trades.map(scene3)).size === 5, 'each trade gets a different landscape scene');

// a thin report: no facts are invented
const thin = report({ findings: [f('website', 'NO_VERIFIED_RESULT', null, null)], recommendations: [], competitors: undefined, summary: undefined });
const thinText = buildVideoPrompt(thin, defaultVideoSettings(thin));
check(thinText.includes('State no facts about the business beyond its name, trade and city') && thinText.includes('do not name any other business') && thinText.includes('Website: No website was found'), 'a thin report says what is not known instead of inventing it');
check(videoOptions(null).facts.length === 0, 'no report: nothing to use');

// AIQR is always pitched (the owner, 8 Dec 2026): first among the 3 products by default, with its talking points, never as something the client lacks
const aiqr = { serviceCode: 'AI_QR', serviceName: 'AIQR', label: 'SUGGESTION' as const, why: 'One AIQR code at the counter opens Google reviews, WhatsApp and payment.', problem: 'Happy customers often leave without an easy way to review.', benefit: 'More reviews from customers who are already there.', discoveryQuestion: 'How do you ask for reviews today?', demoFeature: 'Scan a sample AIQR.' };
const withQr = report({ suggestions: [aiqr, { serviceCode: 'AI_CRM', serviceName: 'AI CRM', label: 'SUGGESTION', why: 'AI CRM keeps every enquiry in one list.' }] });
const qs = defaultVideoSettings(withQr);
check(qs.products.length === 3 && qs.products[0] === 'product:AI_QR' && qs.products.includes('product:APPOINTO'), 'AIQR comes first among the 3 default products, with the best-backed recommendations', qs.products);
const qText = buildVideoPrompt(withQr, qs);
check(qText.includes('- AIQR') && qText.includes('How it works (show as a simple workflow): Scan a sample AIQR.') && qText.includes('Value (a possibility, not a promise): More reviews'), 'AIQR in AMUWA SOLUTIONS with its why, workflow and value', qText.split('AMUWA SOLUTIONS')[1]);
check(videoOptions(withQr).products.some(p => p.id === 'product:AI_CRM'), 'the other pitched products are there for the BA to pick');
check(defaultVideoSettings(r).products.length === 3 && !defaultVideoSettings(r).products.includes('product:AI_QR'), 'a report without AIQR in its catalogue keeps the top 3 recommendations');

const oldQr = report({ suggestions: [{ serviceCode: 'AI_QR', serviceName: 'AI QR', label: 'SUGGESTION', why: 'Not based on anything found in the research: a general suggestion to talk through with the client.' }] });
const oldText = buildVideoPrompt(oldQr, defaultVideoSettings(oldQr));
check(oldText.includes('- AI QR') && !oldText.includes('Not based on anything found') && oldText.includes('no claim about this business'), 'a report saved before the talking points: AIQR is named without the old placeholder text', oldText.split('AMUWA SOLUTIONS')[1]);

console.log(`BA VIDEO PROMPT CHECKS PASSED (${passed})`);
