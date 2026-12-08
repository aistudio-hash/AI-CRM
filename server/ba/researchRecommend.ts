/**
 * Business Associate research: findings -> recommendations from Amuwa's real service catalogue (crm_services). Pure rules, no AI, no network.
 * A gap is reported only when something was Not Detected on a page that loaded (or no verified website was found); anything that could not be
 * checked becomes "confirm with the client" and never a gap. Recommendations promise no results and carry no invented numbers.
 */

import type { ResearchFinding, ResearchFindingKey, ResearchRecommendation, ResearchState, ResearchSuggestion } from '../../shared/contracts.js';

export type { ResearchFinding, ResearchState };
export type FindingKey = ResearchFindingKey;
export type Recommendation = ResearchRecommendation;

interface Rule {
  key: FindingKey;
  /** the states that count as a gap for this finding */
  when: ResearchState[];
  service: string;
  priority: Recommendation['priority'];
  finding: string;
  problem: string;
  why: string;
  benefit: string;
  question: string;
  demo: string;
  /** when the business category is known, the rule applies only to categories this matches (unknown category: the rule applies) */
  fits?: RegExp;
}

/** Businesses customers book a time with. A shop or bakery is not one of them, so "no online booking" there is not a gap worth selling against. */
const BY_APPOINTMENT = /clinic|dent|doctor|hospital|physio|therap|diagnostic|patholog|lab\b|salon|spa\b|beauty|parlou?r|barber|nail|tattoo|makeup|gym|fitness|yoga|pilates|tutor|coach|class|academy|consult|lawyer|advocate|chartered accountant|vet|groom|photograph|repair|service cent|car wash/i;

const RULES: Rule[] = [
  { key: 'website', when: ['NO_VERIFIED_RESULT'], service: 'AI_WEBSITE', priority: 'HIGH',
    finding: 'No verified website was found during research.',
    problem: 'Customers who search for the business may have no page that shows its services and how to reach it.',
    why: 'An AI Website gives the business a page of its own. This is a possible opportunity: confirm with the client whether they already have a website.',
    benefit: 'A place where new customers can see services and send an inquiry.',
    question: 'Where do new customers find you today, and do they ever ask for a website?', demo: 'Show a sample AI Website with the services and inquiry form.' },
  { key: 'booking', when: ['NOT_DETECTED'], service: 'APPOINTO', priority: 'HIGH',
    finding: 'No online appointment booking was detected on the inspected pages.',
    problem: 'Appointments may depend on phone calls and messages.',
    why: 'Appointo lets customers book without repeated manual messages.',
    benefit: 'Fewer back-and-forth messages when fixing a time.',
    question: 'How do customers book an appointment today, and how much time does that take?', demo: 'Book a sample appointment end to end.', fits: BY_APPOINTMENT },
  { key: 'whatsapp', when: ['NOT_DETECTED'], service: 'WHATSAPP_API', priority: 'MEDIUM',
    finding: 'No WhatsApp contact option was detected on the inspected pages.',
    problem: 'Customers who prefer WhatsApp may have no direct way to start a conversation from the website.',
    why: 'The WhatsApp API connects inquiries and reminders to the channel customers already use.',
    benefit: 'Inquiries and reminders on a channel customers already open.',
    question: 'Do customers already message you on WhatsApp, and who answers them?', demo: 'Show an automatic reply and a reminder message.' },
  { key: 'chat', when: ['NOT_DETECTED'], service: 'AI_CALLING', priority: 'MEDIUM',
    finding: 'No chatbot or live chat was detected on the inspected pages.',
    problem: 'Questions outside working hours may wait for a reply.',
    why: 'AI Calling and automation can answer common questions and capture the caller\'s details.',
    benefit: 'Common questions answered and details captured outside working hours.',
    question: 'What happens to a call or message that arrives when nobody is free?', demo: 'Show an automated call or reply capturing a lead.' },
  { key: 'google_listing', when: ['NO_VERIFIED_RESULT'], service: 'GBP_MANAGEMENT', priority: 'MEDIUM',
    finding: 'No verified Google Business Profile listing was found during research.',
    problem: 'The business may be harder to find on maps and local search.',
    why: 'Google Business Profile management sets up and maintains the listing. Confirm with the client whether a listing already exists.',
    benefit: 'A maintained listing with address, hours and reviews in one place.',
    question: 'Do you manage a Google listing today, and who replies to reviews?', demo: 'Show a managed listing with posts and review replies.' },
  { key: 'social_activity', when: ['NOT_DETECTED'], service: 'SOCIAL_MEDIA_MANAGEMENT', priority: 'LOW',
    finding: 'No recent public social media activity was detected.',
    problem: 'A quiet profile gives visitors little reason to trust or follow the business.',
    why: 'Social media management keeps a regular schedule of posts.',
    benefit: 'A regular, consistent public presence.',
    question: 'Who posts for the business today, and how often?', demo: 'Show a monthly content calendar.' },
  { key: 'ads_pixel', when: ['NOT_DETECTED'], service: 'META_ADS_MANAGEMENT', priority: 'LOW',
    finding: 'No advertising or analytics tag was detected on the inspected pages.',
    problem: 'Visits from advertising cannot be measured on the website.',
    why: 'Meta Ads management plans and measures paid campaigns.',
    benefit: 'Campaigns that can be measured against inquiries.',
    question: 'Have you run online ads, and how did you measure the results?', demo: 'Show a sample campaign report.' }
];

const PRIORITY_RANK = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;
/** Amuwa's own order between services of the same priority (the Customer Qualification tie-break, with this catalogue's codes): the AIQR / AI Website / AI CRM ecosystem first. */
const SERVICE_ORDER = ['AI_QR', 'AI_WEBSITE', 'AI_CRM', 'APPOINTO', 'WHATSAPP_API', 'META_ADS_MANAGEMENT', 'SOCIAL_MEDIA_MANAGEMENT', 'AI_CALLING'];
const serviceRank = (code: string) => { const i = SERVICE_ORDER.indexOf(code); return i < 0 ? SERVICE_ORDER.length : i; };
/**
 * Also pitched to every client, apart from the recommendations: nothing here rests on a finding. AIQR always (the owner, 8 Dec 2026: "AIQR should
 * be pitched as well and other products and services as well"), then other services in Amuwa's order until PITCH_TOTAL products are on the table.
 * The words say what the product does and ask; they never claim the client lacks something.
 */
const PITCH_TOTAL = 5;
const ALSO_PITCH: { code: string; problem: string; why: string; benefit: string; question: string; demo: string; fits?: RegExp }[] = [
  { code: 'AI_QR', why: 'One AIQR code at the counter or on the table opens Google reviews, the menu or service list, WhatsApp and payment.',
    problem: 'Happy customers often leave without an easy way to review, message or pay.', benefit: 'More reviews and enquiries from customers who are already there.',
    question: 'When a happy customer leaves, how do you ask them for a Google review today?', demo: 'Scan a sample AIQR and walk through review, WhatsApp and payment.' },
  { code: 'AI_CRM', why: 'AI CRM keeps every customer and enquiry in one list, with follow-up reminders.',
    problem: 'Enquiries and repeat customers can be forgotten when they live in phones and notebooks.', benefit: 'Every enquiry followed up on time.',
    question: 'Where do you keep customer details and enquiries today?', demo: 'Show an enquiry arriving in the CRM and a follow-up reminder.' },
  { code: 'WHATSAPP_API', why: 'The official WhatsApp API adds automatic replies, reminders and broadcasts to the WhatsApp customers already use.',
    problem: 'Answering every message by hand takes time on busy days.', benefit: 'Quicker replies and reminders without typing each one.',
    question: 'How many WhatsApp messages do you answer in a day, and who answers them?', demo: 'Show an automatic reply, a reminder and a broadcast.' },
  { code: 'GBP_MANAGEMENT', why: "Google Business Profile management keeps the listing's hours, photos, posts and review replies up to date.",
    problem: 'An out-of-date listing or unanswered reviews can put off people searching nearby.', benefit: 'A listing that stays current and reviews that get a reply.',
    question: 'Who updates your Google listing and replies to reviews today?', demo: 'Show a managed listing with posts and review replies.' },
  { code: 'SOCIAL_MEDIA_MANAGEMENT', why: 'Social media management plans and posts regular content and reels for the business.',
    problem: 'Posting regularly is hard to keep up alongside running the business.', benefit: 'A steady, consistent presence on Instagram and Facebook.',
    question: 'Who posts for the business today, and how often?', demo: 'Show a monthly content calendar.' },
  { code: 'META_ADS_MANAGEMENT', why: 'Meta Ads management runs Instagram and Facebook ads that open a WhatsApp chat with the business.',
    problem: 'Reaching new customers nearby often depends on word of mouth.', benefit: 'Campaigns measured against the enquiries they bring.',
    question: 'Have you tried online ads, and how did you measure them?', demo: 'Show a sample ad that opens a WhatsApp chat, and its report.' },
  { code: 'APPOINTO', why: 'Appointo takes appointments online and sends reminders.', fits: BY_APPOINTMENT,
    problem: 'Fixing appointment times by phone and messages takes back-and-forth.', benefit: 'Fewer messages to fix a time, fewer missed appointments.',
    question: 'How do customers book an appointment today?', demo: 'Book a sample appointment end to end.' },
  { code: 'AI_CALLING', why: "AI Calling answers common calls and captures the caller's details when nobody is free.",
    problem: 'Calls that come in when everyone is busy can be missed.', benefit: "Common questions answered and callers' details captured.",
    question: 'What happens to a call that comes in when nobody is free?', demo: 'Show an automated call capturing a lead.' }
];
const UNCHECKED: ResearchState[] = ['UNABLE_TO_VERIFY', 'ACCESS_RESTRICTED', 'REQUIRES_CONFIRMATION'];

/** Findings + the live catalogue (+ the business category, when known) -> recommendations (high priority first, one per service) and the findings to confirm with the client. */
export function recommend(findings: ResearchFinding[], catalogue: { code: string; name: string }[], category: string | null = null): { recommendations: Recommendation[]; toConfirm: FindingKey[]; suggestions: ResearchSuggestion[] } {
  const byCode = new Map(catalogue.map(c => [c.code, c.name]));
  const toConfirm = findings.filter(x => UNCHECKED.includes(x.state)).map(x => x.key);
  const seen = new Set<string>();
  const recommendations: Recommendation[] = [];
  for (const x of findings) {
    const rule = RULES.find(r => r.key === x.key && r.when.includes(x.state) && !(category?.trim() && r.fits && !r.fits.test(category)));
    const name = rule && byCode.get(rule.service);
    if (!rule || !name || seen.has(rule.service)) continue;
    seen.add(rule.service);
    recommendations.push({
      findingKey: rule.key, finding: rule.finding, evidenceUrl: x.evidenceUrl, problem: rule.problem, serviceCode: rule.service, serviceName: name,
      why: rule.why, benefit: rule.benefit, discoveryQuestion: rule.question, demoFeature: rule.demo,
      confidence: x.state === 'NO_VERIFIED_RESULT' ? 'MEDIUM' : 'HIGH', priority: rule.priority
    });
  }
  recommendations.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || serviceRank(a.serviceCode) - serviceRank(b.serviceCode));
  const suggestions: ResearchSuggestion[] = [];
  for (const p of ALSO_PITCH) {
    if (!byCode.has(p.code) || seen.has(p.code) || (category?.trim() && p.fits && !p.fits.test(category))) continue;
    if (p.code !== 'AI_QR' && recommendations.length + suggestions.length >= PITCH_TOTAL) continue;
    suggestions.push({ serviceCode: p.code, serviceName: byCode.get(p.code) as string, label: 'SUGGESTION', why: p.why, problem: p.problem, benefit: p.benefit,
      discoveryQuestion: p.question, demoFeature: p.demo, note: 'Not based on anything found in the research: a product to offer every client.' });
  }
  return { recommendations, toConfirm, suggestions };
}
