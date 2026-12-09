/**
 * Business Associate research: turning findings into recommendations from Amuwa's real catalogue (server/ba/researchRecommend.ts).
 * Pure rules: no network, no database, no AI. A gap is only reported for something that was Not Detected on a page that loaded.
 */
import { recommend, type ResearchFinding } from '../../server/ba/researchRecommend.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

const NOW = '2026-12-03T10:00:00.000Z';
const CATALOGUE = ['AI_WEBSITE', 'APPOINTO', 'WHATSAPP_API', 'AI_CALLING', 'AI_CRM', 'GBP_MANAGEMENT', 'GMB_RANKING', 'SOCIAL_MEDIA_MANAGEMENT', 'META_ADS_MANAGEMENT']
  .map(code => ({ code, name: code.replace(/_/g, ' ') }));
const f = (key: ResearchFinding['key'], state: ResearchFinding['state'], extra: Partial<ResearchFinding> = {}): ResearchFinding =>
  ({ key, state, evidenceUrl: 'https://acme.example/', detail: null, checkedAt: NOW, ...extra });

// ---- a confirmed gap becomes a recommendation with its evidence
let out = recommend([f('booking', 'NOT_DETECTED')], CATALOGUE);
check(out.recommendations.length === 1 && out.recommendations[0].serviceCode === 'APPOINTO' && out.recommendations[0].serviceName === 'APPOINTO', 'no booking on a loaded page recommends Appointo', out);
const r = out.recommendations[0];
check(r.finding && r.evidenceUrl === 'https://acme.example/' && r.problem && r.why && r.benefit && r.discoveryQuestion && r.demoFeature, 'every recommendation carries finding, evidence, problem, why, benefit, question and demo feature', r);
check(!/guarantee|will increase|\d+%/i.test(`${r.benefit} ${r.why} ${r.problem}`), 'no promised results or invented numbers');

// ---- appointment booking is recommended only to a business customers book a time with
const bookingFor = (category: string | null) => recommend([f('booking', 'NOT_DETECTED'), f('whatsapp', 'NOT_DETECTED')], CATALOGUE, category).recommendations.map(x => x.serviceCode).join('|');
check(bookingFor('Bakery') === 'WHATSAPP_API' && bookingFor('Clothing store') === 'WHATSAPP_API', 'a bakery or a shop gets no Appointo for "no online booking"; other gaps still count', [bookingFor('Bakery'), bookingFor('Clothing store')]);
check(bookingFor('Dental clinic') === 'APPOINTO|WHATSAPP_API' && bookingFor('Beauty salon') === 'APPOINTO|WHATSAPP_API' && bookingFor('Gym') === 'APPOINTO|WHATSAPP_API', 'a clinic, salon or gym still gets Appointo', [bookingFor('Dental clinic'), bookingFor('Beauty salon'), bookingFor('Gym')]);
check(bookingFor(null) === 'APPOINTO|WHATSAPP_API' && bookingFor('  ') === 'APPOINTO|WHATSAPP_API', 'with no category on file the booking gap still counts (nothing says it does not fit)', bookingFor(null));

// ---- no website found by search: an opportunity "subject to confirmation", never a statement that none exists
out = recommend([f('website', 'NO_VERIFIED_RESULT', { evidenceUrl: null })], CATALOGUE);
check(out.recommendations[0]?.serviceCode === 'AI_WEBSITE' && out.recommendations[0].confidence === 'MEDIUM' && /confirm/i.test(out.recommendations[0].why), 'no verified website: AI Website, medium confidence, to be confirmed with the client', out);

// ---- anything that could not be checked is a "confirm with the client", not a gap
out = recommend([f('booking', 'UNABLE_TO_VERIFY'), f('whatsapp', 'ACCESS_RESTRICTED'), f('chat', 'REQUIRES_CONFIRMATION')], CATALOGUE);
check(out.recommendations.length === 0 && out.toConfirm.join() === 'booking,whatsapp,chat', 'unable to verify / restricted / needs confirmation make no recommendation', out);

// ---- present and not-applicable findings recommend nothing
out = recommend([f('booking', 'VERIFIED_PRESENT'), f('ecommerce', 'NOT_APPLICABLE')], CATALOGUE);
check(out.recommendations.length === 0 && out.toConfirm.length === 0, 'verified present and not applicable recommend nothing');

// ---- only services Amuwa really offers
out = recommend([f('booking', 'NOT_DETECTED')], CATALOGUE.filter(c => c.code !== 'APPOINTO'));
check(out.recommendations.length === 0, 'a service missing from the catalogue is never recommended', out);

// ---- order: high priority first, one recommendation per service
out = recommend([f('social_activity', 'NOT_DETECTED'), f('website', 'NO_VERIFIED_RESULT', { evidenceUrl: null }), f('booking', 'NOT_DETECTED'), f('chat', 'NOT_DETECTED'), f('whatsapp', 'NOT_DETECTED')], CATALOGUE);
const codes = out.recommendations.map(x => x.serviceCode);
check(out.recommendations[0].priority === 'HIGH' && out.recommendations.every((x, i, a) => i === 0 || rank(a[i - 1].priority) <= rank(x.priority)), 'high priority first', out.recommendations.map(x => `${x.serviceCode}:${x.priority}`));
check(new Set(codes).size === codes.length, 'one recommendation per service', codes);
function rank(p: string) { return p === 'HIGH' ? 0 : p === 'MEDIUM' ? 1 : 2; }

// ---- same priority: Amuwa's own order decides (the Customer Qualification tie-break: AIQR, AI Website, AI CRM, Appointo, WhatsApp, Meta Ads, social, AI Calling)
out = recommend([f('booking', 'NOT_DETECTED'), f('website', 'NO_VERIFIED_RESULT', { evidenceUrl: null })], CATALOGUE);
check(out.recommendations.map(x => x.serviceCode).join() === 'AI_WEBSITE,APPOINTO', 'between two high-priority gaps the AI Website comes before Appointo whatever order the findings arrive in', out.recommendations.map(x => x.serviceCode));
out = recommend([f('chat', 'NOT_DETECTED'), f('whatsapp', 'NOT_DETECTED')], CATALOGUE);
check(out.recommendations.map(x => x.serviceCode).join() === 'WHATSAPP_API,AI_CALLING', 'and WhatsApp before AI Calling at the same priority', out.recommendations.map(x => x.serviceCode));

// ---- also pitched to every client (the owner, 8 Dec 2026): AIQR always, then other services in Amuwa's order up to 5 products in all;
// labelled as suggestions, never presented as something found, never worded as something the client lacks
const WITH_AIQR = [...CATALOGUE, { code: 'AI_QR', name: 'AIQR' }];
out = recommend([f('booking', 'NOT_DETECTED')], WITH_AIQR);
check(out.suggestions.map(x => x.serviceCode).join() === 'AI_QR,AI_CRM,WHATSAPP_API,GBP_MANAGEMENT', 'AIQR first, then other products until 5 are pitched (1 recommendation + 4)', out.suggestions.map(x => x.serviceCode));
check(out.suggestions.every(x => x.label === 'SUGGESTION' && !('findingKey' in x) && /not based on/i.test(x.note ?? '') && x.discoveryQuestion && x.demoFeature && x.benefit && !/(lacks?|does not have|missing)/i.test(`${x.why} ${x.problem}`)), 'each comes with a talking point, a question and a demo, marked as not based on a finding, never "lacks"', out.suggestions);
out = recommend(['booking', 'whatsapp', 'chat', 'social_activity', 'ads_pixel'].map(k => f(k as never, 'NOT_DETECTED')), WITH_AIQR, 'Salon');
check(out.recommendations.length === 5 && out.suggestions.map(x => x.serviceCode).join() === 'AI_QR', 'AIQR is pitched even when 5 products are already recommended', out.suggestions.map(x => x.serviceCode));
out = recommend([f('chat', 'NOT_DETECTED')], WITH_AIQR, 'Bakery');
check(!out.suggestions.some(x => x.serviceCode === 'APPOINTO') && !out.suggestions.some(x => x.serviceCode === 'AI_CALLING'), 'appointment booking is not pitched to a bakery, and a recommended product is not pitched twice', out.suggestions.map(x => x.serviceCode));
out = recommend([f('booking', 'NOT_DETECTED')], CATALOGUE);
check(!out.suggestions.some(x => x.serviceCode === 'AI_QR') && out.suggestions[0].serviceCode === 'AI_CRM', 'a service the catalogue does not have is not pitched');
out = recommend([], [{ code: 'AI_CRM', name: 'AI CRM' }]);
check(out.suggestions.length === 1 && out.recommendations.length === 0, 'with no gap found the products are still pitched, apart from the recommendations');

console.log(`${passed} research recommendation checks passed`);
