/**
 * Business Associate sales pitch (src/lib/baPitch.ts): built only from the stored research report. It states what was verified, turns the real recommendations
 * into talking points with discovery questions and a demo plan, and never claims the client "has none" of something that was only "not detected" or not checked.
 */
import { buildPitch, pitchText } from '../../src/lib/baPitch.js';
import { buildResearchDoc } from '../../src/lib/baResearchDoc.js';
import { trustedReport } from '../../src/lib/baResearch';
import type { BaResearchReport, ResearchFinding, ResearchRecommendation } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

const NOW = '2026-12-03T10:00:00.000Z';
const f = (key: ResearchFinding['key'], state: ResearchFinding['state'], detail: string | null = null): ResearchFinding => ({ key, state, evidenceUrl: 'https://acme.example/', detail, checkedAt: NOW });
const rec = (over: Partial<ResearchRecommendation> = {}): ResearchRecommendation => ({
  findingKey: 'booking', finding: 'No online appointment booking was detected on the pages checked.', evidenceUrl: 'https://acme.example/', problem: 'Patients must phone to book.',
  serviceCode: 'WEB_BOOKING', serviceName: 'Online booking', why: 'A booking page lets patients book outside clinic hours.', benefit: 'Fewer missed calls.',
  discoveryQuestion: 'How do patients book today?', demoFeature: 'Booking page with live slots', confidence: 'HIGH', priority: 'HIGH', ...over
});
const report = (over: Partial<BaResearchReport> = {}): BaResearchReport => ({
  business: { name: 'Smile Clinic', category: 'Dental clinic', city: 'Pune' },
  findings: [f('website', 'VERIFIED_PRESENT', 'Loaded: Smile Clinic'), f('instagram', 'VERIFIED_PRESENT', 'Public profile @smile: 2,345 followers, 87 posts.'), f('booking', 'NOT_DETECTED'), f('chat', 'UNABLE_TO_VERIFY')],
  recommendations: [rec(), rec({ findingKey: 'chat', serviceCode: 'CHATBOT', serviceName: 'Chatbot', priority: 'LOW', discoveryQuestion: 'Who answers patient questions after hours?', demoFeature: 'Chatbot answering fees and timings', why: 'Answers common questions at any hour.', benefit: 'Fewer repeat calls.' })],
  toConfirm: ['chat', 'google_listing'], sources: [], ...over
});

// no research yet: there is nothing to pitch from
check(buildPitch(null).length === 0 && pitchText([]) === '', 'with no stored research there is no pitch');

const sections = buildPitch(report());
const text = pitchText(sections);
const titles = sections.map(s => s.title);
check(titles.join('|') === 'Opening|What I verified|Where I see opportunities|Questions to ask|Recommended demo order|Confirm with the client|Possible objections|Next step', 'a pitch has opening, verified facts, opportunities, questions, demo plan, items to confirm and a next step, in that order', titles);
check(/Smile Clinic/.test(text) && /Dental clinic/.test(text) && /Pune/.test(text), 'it names the business, its category and city');
check(sections[1].lines.some(l => /Website/.test(l) && /Loaded: Smile Clinic/.test(l)) && sections[1].lines.some(l => /Instagram/.test(l) && /2,345 followers/.test(l)), 'verified facts are listed with what was found');
check(!sections[1].lines.some(l => /Online appointment booking|Chatbot/.test(l)), 'only verified findings are stated as facts (not detected and unable-to-verify ones are not)');
check(sections[2].lines.length === 2 && /Online booking/.test(sections[2].lines[0]) && /Chatbot/.test(sections[2].lines[1]) && /Fewer missed calls/.test(sections[2].lines[0]), 'each recommendation is a talking point with its service and benefit, highest priority first', sections[2]);
check(sections[3].lines.join('|') === 'How do patients book today?|Who answers patient questions after hours?', 'discovery questions come from the recommendations');
check(sections[4].lines.join('|') === '1. Booking page with live slots|2. Chatbot answering fees and timings', 'the demo plan comes from the recommendations');
check(/Chatbot or live chat/.test(sections[5].lines.join(' ')) && /Google Business Profile/.test(sections[5].lines.join(' ')) && /ask rather than assume/i.test(sections[5].lines.join(' ')), 'what could not be verified is to confirm with the client, and says so');
check(!/undefined|null|\[object/.test(text), 'no placeholder leaks into the text');
check(!/\b(does not have|doesn't have|has no|lacks|missing)\b/i.test(text), 'the pitch never states that the client lacks something');

// priority order is respected even when the stored order differs
const reordered = buildPitch(report({ recommendations: [rec({ findingKey: 'chat', serviceName: 'Chatbot', priority: 'LOW' }), rec({ serviceName: 'Online booking', priority: 'HIGH' }), rec({ findingKey: 'whatsapp', serviceName: 'WhatsApp desk', priority: 'MEDIUM' })] }));
check(reordered[2].lines.map(l => l.split(':')[0]).join('|') === 'Online booking|WhatsApp desk|Chatbot', 'opportunities are ordered high, medium, low', reordered[2]);

// no recommendations: say so and keep the conversation going; duplicate questions appear once
const none = buildPitch(report({ recommendations: [], toConfirm: [] }));
check(none.map(s => s.title).join('|') === 'Opening|What I verified|Where I see opportunities|Next step' && /No Amuwa service is recommended/.test(none[2].lines.join(' ')), 'with no recommendation the pitch says so and leaves out the empty sections', none.map(s => s.title));
check(buildPitch(report({ recommendations: [rec(), rec({ serviceName: 'Second', priority: 'MEDIUM' })] }))[3].lines.length === 1, 'the same question is asked once');
check(/so I can talk about what I actually saw/.test(none[0].lines[0]), 'with verified findings the opening says the BA saw them', none[0]);
const unverified = buildPitch(report({ findings: [], recommendations: [], toConfirm: [] }))[0].lines[0];
check(/could not confirm much/.test(unverified) && !/actually saw/.test(unverified), 'with nothing verified the opening does not claim the BA saw anything', unverified);

// a report with nothing verified: no verified section, no invented facts
const bare = buildPitch(report({ findings: [f('website', 'UNABLE_TO_VERIFY')], recommendations: [], toConfirm: ['website'], business: undefined }));
check(!bare.some(s => s.title === 'What I verified') && /this business/i.test(bare[0].lines.join(' ')), 'with nothing verified there is no facts section, and an unnamed business is "this business"', bare.map(s => s.title));

// competitors: only the stored comparison sentences
const comp = buildPitch(report({ findings: [f('website', 'VERIFIED_PRESENT'), f('booking', 'NOT_DETECTED')], competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [
  { name: 'A', website: 'https://a.example', phone: null, sourceUrl: null, checkedAt: NOW, signals: { website: 'VERIFIED_PRESENT', booking: 'VERIFIED_PRESENT', whatsapp: 'NOT_DETECTED', chat: 'NOT_DETECTED', mobile: 'VERIFIED_PRESENT' } }] } }));
check(comp.some(s => s.title === 'Compared with nearby businesses' && /1 of 1 competitors/.test(s.lines.join(' '))), 'a stored competitor comparison is included as the stored sentence', comp.map(s => s.title));

// a website not confirmed as this business: nothing read from it is stated as the client's, and the website is the first thing to confirm
{
  const unc = buildPitch(trustedReport(report({ identity: { confidence: 'UNCERTAIN', evidence: ['not found'] } })));
  const t = pitchText(unc);
  check(!unc.some(s => s.title === 'What I verified') && !/Loaded: Smile Clinic|2,345 followers/.test(t), 'with the identity not confirmed, nothing from that website is stated as verified', unc);
  check(/ask rather than assume: Website/.test(t), 'and the website is the first thing to confirm with the client', t);
  const sure = buildPitch(trustedReport(report({ identity: { confidence: 'LIKELY', evidence: [] } })));
  check(sure.some(s => s.title === 'What I verified'), 'a likely identity keeps the verified facts');
}
// The research as an editable document for the PDF (src/lib/baResearchDoc.ts): only what the report holds, with the same wording as the page.
{
  const doc = buildResearchDoc(report(), { name: 'Dr Rao', company: 'Smile Clinic', address: 'FC Road, Pune', phone: null, category: 'Dental clinic' }, '3 Dec 2026', 'Opening\n- Hello');
  const heads = doc.sections.map(x => x.heading);
  check(doc.title === 'Business Research: Smile Clinic' && /Pune/.test(doc.subtitle) && /3 Dec 2026/.test(doc.subtitle), 'the document is titled with the business and dated with the research', doc);
  check(heads[0] === 'Business overview' && heads.includes('Website') && heads.includes('Competitors') && heads.includes('Recommended products') && heads.includes('Sales pitch'), 'it has the research page\'s sections and the pitch', heads);
  const all = doc.sections.map(x => x.body).join('\n');
  check(/Online appointment booking: Not detected/.test(all) && /Chatbot or live chat: Unable to verify/.test(all) && !/does not have/.test(all), 'findings keep their research wording ("not detected" is never "does not have")');
  check(doc.sections.find(x => x.heading === 'Competitors')!.body === 'Competitors were not researched.', 'no competitor lookup stored: the section says so instead of inventing businesses');
  check(!buildResearchDoc(report(), { name: 'X', company: null, address: null, phone: null, category: null }, null, null).sections.some(x => x.heading === 'Sales pitch'), 'no pitch: no empty pitch section');
}
// AIQR and the other products pitched to every client: their own section, their questions and demos join the plan, and the PDF lists them
{
  const withQr = report({ suggestions: [{ serviceCode: 'AI_QR', serviceName: 'AIQR', label: 'SUGGESTION', why: 'One AIQR code opens Google reviews, WhatsApp and payment.', benefit: 'More reviews.', discoveryQuestion: 'How do you ask for reviews today?', demoFeature: 'Scan a sample AIQR.' }] });
  const ps = buildPitch(withQr);
  const also = ps.find(x => x.title === 'Also worth offering');
  check(!!also && also.lines[0].startsWith('AIQR: One AIQR code') && ps.find(x => x.title === 'Questions to ask')!.lines.includes('How do you ask for reviews today?') && ps.find(x => x.title === 'Recommended demo order')!.lines.some(l => l.endsWith('Scan a sample AIQR.')), 'AIQR is pitched with its question and demo', ps);
  const d = buildResearchDoc(withQr, { name: 'X', company: null, address: null, phone: null, category: null }, null, null);
  check(d.sections.some(x => x.heading.startsWith('Also worth offering') && x.body.includes('AIQR')), 'the PDF lists AIQR under "Also worth offering"');
}
console.log(`${passed} sales pitch checks passed`);
