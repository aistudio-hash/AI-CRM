import type { ProposalInsights, ProposalOffer } from '../../../shared/contracts';
import { brief, hooksFor } from './proposalHooks';

/**
 * The words and the order of the client's quotation page, per industry (docs/QUOTATION_CART_AND_PROPOSALS.md, "Interactive quotation"). Which products
 * exist, what they cost and what is recommended always comes from the server: a line here is shown only when the catalogue has a matching product.
 */
const SELLS: Record<string, string> = {
  jewellery: 'jewellery', fashion: 'fashion', restaurant: 'restaurants', cafe: 'cafes', healthcare: 'healthcare', bakery: 'bakeries', salon: 'salons', realestate: 'real estate', technology: 'technology',
  manufacturing: 'manufacturing', retail: 'retail', education: 'education', fitness: 'fitness', automobile: 'automobile', hospitality: 'hospitality'
};
/** "real estate"; empty for a business whose industry is not known. */
export const industryName = (trade: string) => SELLS[trade] ?? '';

// ---- 2. problems ----
/** Questions that hold for the trade in general (never a claim about this business); they only fill up when the research found fewer than three. */
const COMMON: Record<string, string[]> = {
  realestate: ["Your leads are waiting. Your competitors aren't!", 'Still answering the same property enquiries?', 'Great properties deserve more than missed calls.', 'Too many leads, too little follow-up?'],
  jewellery: ['Wedding season is loud. Are your replies on time?', 'Still typing the gold rate forty times a day?', 'They loved the necklace. Did anyone follow up?'],
  restaurant: ['One hand on the tawa, one on the phone?', 'Full tables, or full of missed calls?', 'Regulars love you. When did you last say hello?'],
  cafe: ['Great coffee. Who is answering the messages?', 'Regulars love you. When did you last say hello?', 'Empty afternoons need a little nudge?'],
  bakery: ["Birthday orders don't wait for a free hand!", 'Still taking cake orders between phone calls?', 'Festive rush, or festive panic?'],
  education: ['Admission season, or phone-ringing season?', 'Parents ask today. Do they hear back tomorrow?', 'Bright students deserve quick answers.'],
  fitness: ["Trial today, forgotten by Monday?", "Memberships expire quietly. Reminders shouldn't!", "Your trainers count reps. Who's counting enquiries?"],
  salon: ['Scissors in one hand, phone in the other?', 'Loved the haircut. When is the next one?', "Empty chairs don't book themselves!"],
  healthcare: ['Phone ringing, patient waiting?', "Missed appointments shouldn't be routine.", 'Same question, tenth patient today?'],
  retail: ['Window shoppers today. Forgotten by tomorrow?', 'New stock arrived. Do your customers know?', 'Great shop. Quiet inbox?'],
  fashion: ['New collection in. Do your customers know?', 'Liked on Instagram. Lost in the inbox?', 'Your style is on trend. Is your follow-up?'],
  hospitality: ['Guests ask at midnight. Who replies?', 'Lovely rooms. Slow replies?', 'Checked out happy. Coming back?'],
  automobile: ['Test drive done. Follow-up pending?', 'Service due. Does the owner know?', 'Three enquiries, one phone?'],
  manufacturing: ['Quotation sent. Then silence?', 'Machines never stop. Do enquiries?', 'Repeat orders need a gentle reminder?'],
  technology: ['Demo done. Follow-up pending?', 'You automate clients. Who automates you?', 'Leads everywhere, answers nowhere?'],
  general: ['Customers ask today. Do they hear back today?', 'Too many enquiries, too little follow-up?', 'Good work deserves more than missed calls.']
};
export interface Problem { line: string; found: string; detail?: string; service?: string; noProduct?: boolean }
/** At most four short lines: what the research and the client's own words say first, then the trade's common questions up to three. */
export function problemsFor(offers: ProposalOffer[], insights: ProposalInsights, trade: string): Problem[] {
  const named = offers.filter(o => o.challenge).map(o => ({ service: o.service ?? '', challenge: o.challenge, benefit: null, noProduct: o.status === 'NO_PRODUCT', text: o.challenge }));
  const told = [...(insights.requirements ?? []), ...(insights.weaknesses ?? []), ...(insights.opportunities ?? [])].map(x => ({ service: x, challenge: x, benefit: null, text: x }));
  const seen = new Set<string>();
  const raw = [...named, ...told].filter(x => { const k = brief(x.text).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4);
  const lines = hooksFor(raw, trade === 'cafe' ? 'restaurant' : trade);
  const out = raw.map((x, i): Problem => ({
    line: lines[i], found: lines[i] === brief(x.text) ? '' : brief(x.text), detail: x.text,
    // only an offer names a service; a finding in words is matched to one on its card (fixFor)
    service: 'noProduct' in x && !x.noProduct ? x.service : undefined, noProduct: 'noProduct' in x && x.noProduct === true }))
    // a further finding that has no line of its own says less than the three before it
    .filter((p, i) => i < 3 || p.found);
  for (const q of COMMON[trade] ?? COMMON.general) if (out.length < 3 && !out.some(o => o.line === q)) out.push({ line: q, found: '' });
  return out;
}

// ---- 3. solutions by industry: what the client gets, and the product that does it ----
type Outcome = [title: string, product: RegExp];
const CHAT = /whatsapp (ai )?chatbot/i, CALL = /calling/i, BOOK = /appointo|booking auto/i, CRM = /^ai crm/i, QR = /^ai ?qr/i, SALES = /sales automation/i, SITE = /webtara|website/i, PANEL = /whatsapp api panel/i, SOCIAL = /social media/i, ADS = /meta ads/i, VIDEO = /ai video/i;
const OUTCOMES: Record<string, Outcome[]> = {
  realestate: [['Property enquiries, answered instantly', CHAT], ['Smart lead follow-ups', CALL], ['Turn enquiries into site visits', BOOK], ['Listings people can find', SITE], ['New buyers from Facebook and Instagram', ADS], ['Every buyer in one place', CRM]],
  restaurant: [['Menu and order questions, handled', CHAT], ['Happy diners, more reviews', QR], ['Your dishes in their feed, every day', SOCIAL], ['Order updates that send themselves', /petpooja/i], ['Tables booked without phone calls', BOOK]],
  jewellery: [["Today's gold rate, sent for you", /gold rate auto/i], ['Customers engaged between festivals', PANEL], ['Bishi collections on time', /bishi/i], ['Happy customers, more reviews', QR], ['Catalogue questions, answered', CHAT]],
  education: [['Admission enquiries, answered instantly', CHAT], ['Student follow-ups, never forgotten', CALL], ['Counselling slots booked online', BOOK], ['More admission enquiries', ADS], ['Every enquiry in one place', CRM]],
  fitness: [['Membership enquiries, answered', CHAT], ['Trials booked in a tap', BOOK], ['Happy members, more reviews', QR], ['New members from your area', ADS], ['Renewal reminders on time', SALES]],
  salon: [['Appointments that book themselves', BOOK], ['Happy clients, more reviews', QR], ['Found when they search nearby', SITE], ['Price questions, answered', CHAT], ['Clients back in the chair', SALES]],
  healthcare: [['Appointments without the phone queue', BOOK], ['Common questions, answered', CHAT], ['Easy to find on Google', SITE], ['Reminder calls made for you', CALL]],
  retail: [['Offers straight to WhatsApp', PANEL], ['Happy shoppers, more reviews', QR], ['Your shop in their feed, every day', SOCIAL], ['Stock questions, answered', CHAT], ['Shoppers followed up', SALES]],
  fashion: [['New collections, straight to WhatsApp', PANEL], ['Instagram enquiries in one inbox', /instagram panel/i], ['New collections in their feed, every day', SOCIAL], ['Style questions, answered', CHAT], ['Shoppers followed up', SALES]],
  bakery: [['Cake orders, answered instantly', CHAT], ['Festive offers to every customer', PANEL], ['Sweet reviews on Google', QR], ['Festive offers on Reels', VIDEO], ['Easy to find on Google', SITE]],
  hospitality: [['Guest questions, day and night', CHAT], ['Bookings without back-and-forth', BOOK], ['Happy guests, more reviews', QR], ['A website that welcomes', SITE]],
  automobile: [['Test drives booked in a tap', BOOK], ['Every enquiry called back', CALL], ['Service reminders on time', SALES], ['Every buyer in one place', CRM]],
  manufacturing: [['Every quotation followed up', SALES], ['Dealers and orders in one place', CRM], ['Payment reminders from Tally', /tally/i], ['A website buyers can trust', SITE]],
  technology: [['Leads followed up on time', SALES], ['Demos booked without emails', BOOK], ['Support questions, answered', CHAT], ['Connected to your CRM', /crm integration/i]],
  general: [['Enquiries, answered instantly', CHAT], ['Smart lead follow-ups', CALL], ['Appointments without phone calls', BOOK], ['Every customer in one place', CRM], ['Offers straight to WhatsApp', PANEL]]
};
OUTCOMES.cafe = OUTCOMES.restaurant;
export const outcomesFor = (trade: string): Outcome[] => OUTCOMES[trade] ?? OUTCOMES.general;
export const outcomeOf = (trade: string, service: string) => outcomesFor(trade).find(([, re]) => re.test(service))?.[0] ?? OUTCOMES.general.find(([, re]) => re.test(service))?.[0] ?? '';

// ---- product families: how the catalogue's own services are grouped (the first match wins; a new service nobody grouped goes to "More services") ----
export type FamilyId = 'whatsapp' | 'calling' | 'crm' | 'aiqr' | 'appointo' | 'website' | 'automation' | 'messaging' | 'integrations' | 'google' | 'creative' | 'more';
export const FAMILIES: { id: FamilyId; name: string; line: string; test: RegExp }[] = [
  { id: 'messaging', name: 'SMS, RCS & Instagram', line: 'Beyond WhatsApp', test: /\brcs\b|\bsms\b|instagram (panel|add)/i },
  { id: 'whatsapp', name: 'WhatsApp API', line: 'Chat, campaigns, trust', test: /whatsapp|blue tick|template approval/i },
  { id: 'calling', name: 'AI Calling', line: 'Calls made for you', test: /calling|voice message|crocodial/i },
  { id: 'integrations', name: 'Integrations', line: 'Tools that talk', test: /integration/i },
  { id: 'crm', name: 'AI CRM', line: 'Every lead, one place', test: /^ai crm/i },
  { id: 'aiqr', name: 'AIQR', line: 'Reviews made easy', test: /^ai ?qr/i },
  { id: 'appointo', name: 'Appointo & Booking', line: 'Slots fill themselves', test: /appointo|booking/i },
  { id: 'website', name: 'WebTara Website', line: 'Found and trusted', test: /webtara|website/i },
  { id: 'google', name: 'Social Media & Ads', line: 'Be seen nearby', test: /google|gmb|meta ads|social media|starter package|growth package/i },
  { id: 'creative', name: 'AI Video', line: 'Your offer in a minute', test: /creative|video|design|branding|shoot|reel|gold rate package/i },
  { id: 'automation', name: 'Automations', line: 'Routine, on autopilot', test: /automation/i },
  { id: 'more', name: 'More services', line: 'Also from Amuwa', test: /./ }
];
/** The order on the page: the families the owner named first. */
export const FAMILY_ORDER: FamilyId[] = ['whatsapp', 'calling', 'crm', 'aiqr', 'appointo', 'website', 'automation', 'messaging', 'integrations', 'google', 'creative', 'more'];
export const familyOf = (service: string): FamilyId => FAMILIES.find(f => f.test.test(service))!.id;
/** The price sheet's name without its remarks: "Blue Tick (verified badge) – one-time" is "Blue Tick". */
export const shortName = (service: string) => service.replace(/\s*\([^)]*\)/g, '').replace(/\s+[–-]\s+one[- ]time$/i, '').trim();

// ---- 5. questions ----
const WHO: Record<string, string> = { realestate: 'property enquiries', restaurant: 'orders and table questions', cafe: 'orders and questions', bakery: 'cake orders', jewellery: 'customer enquiries', education: 'admission enquiries',
  fitness: 'membership enquiries', salon: 'client enquiries', healthcare: 'patient questions', retail: 'shopper questions', fashion: 'shopper questions', hospitality: 'guest questions', automobile: 'buyer enquiries' };
const VISIT: Record<string, string> = { realestate: 'property site visits', education: 'counselling sessions', fitness: 'trial sessions', salon: 'appointments', healthcare: 'appointments', automobile: 'test drives', restaurant: 'tables', hospitality: 'visits' };
export interface Faq { id: string; q: string; a: string }
const FAQS: { id: string; test: RegExp; q: (trade: string) => string; a: string }[] = [
  { id: 'chatbot', test: /chatbot/i, q: t => `Can the chatbot really handle ${WHO[t] ?? 'customer questions'}?`, a: 'It answers the common questions you approve, day and night, and your team takes over whenever a person is needed.' },
  { id: 'bluetick', test: /blue tick/i, q: () => 'Is the Blue Tick guaranteed?', a: 'No one can promise it: Meta decides. We prepare and submit your application correctly.' },
  { id: 'whatsapp', test: /whatsapp|template approval/i, q: t => `How will WhatsApp help me manage ${WHO[t] ?? 'customer enquiries'}?`, a: 'Conversations come to one panel, and you can send approved messages and offers to customers who agreed to hear from you.' },
  { id: 'calling', test: /calling/i, q: () => 'Can AI Calling follow up with my leads?', a: 'Yes. It calls the leads you choose, with a script you approve.' },
  { id: 'booking', test: /appointo|booking/i, q: t => `Can customers book ${VISIT[t] ?? 'appointments'} themselves?`, a: 'Yes. They pick a free slot from the times you open, without calling you.' },
  { id: 'crm', test: /^ai crm|crm integration/i, q: () => 'How does a CRM help with many leads?', a: 'Every lead, its owner and its next follow-up sit in one place, so nothing depends on memory.' },
  { id: 'aiqr', test: /^ai ?qr/i, q: () => 'What does AIQR do at my counter?', a: 'Customers scan it to reach you and share their feedback in a few taps.' },
  { id: 'website', test: /webtara|website/i, q: () => 'Do I need to write the website myself?', a: 'No. You share your details and photos; we prepare the pages and you approve them.' },
  { id: 'sales', test: /sales automation|gold rate auto|bishi|petpooja|shopify|tally/i, q: () => 'Will automation change how my team works?', a: 'It takes over the routine messages. Your team keeps the conversations that need a person.' },
  { id: 'google', test: /google|gmb|meta ads|social media/i, q: () => 'How soon will I see results online?', a: 'It depends on your area and competition, so we never promise a date. Your Business Associate explains what to expect.' }
];
/** At most five, for what is in the quotation first (it follows the cart), then what suits the industry; support and the next step always close it. */
export function faqsFor(chosen: string[], suggested: string[], trade: string): Faq[] {
  const pick = (names: string[]) => names.map(n => FAQS.find(f => f.test.test(n))).filter((f): f is (typeof FAQS)[number] => !!f);
  const list = [...new Set([...pick(chosen), ...pick(suggested)])].slice(0, 3).map(f => ({ id: f.id, q: f.q(trade), a: f.a }));
  return [...list,
    { id: 'support', q: 'What support do I get after I start?', a: 'Our onboarding team sets things up with you, and your Business Associate stays your point of contact.' },
    { id: 'next', q: 'What happens after I accept?', a: 'You can pay securely online where it is available; your invoice follows once the payment is verified.' }];
}

/** Words of a problem and the product that answers them. */
const ANSWERS: [RegExp, RegExp][] = [
  [/book|appointment|slot|reserv/i, BOOK], [/review|rating|reputation/i, QR], [/website|google|search|found|online presence|visib/i, SITE],
  [/call|phone/i, CALL], [/enquir|inquir|message|whatsapp|repl|question/i, CHAT], [/follow|repeat|return|come back|retention|lead/i, SALES], [/social|instagram|facebook|post|reel/i, SOCIAL]
];

/**
 * The service a problem's card turns over to: the offer's own; else the product its words point to; else the industry's next one. Only a
 * product Amuwa sells to this client, none twice where another will do. None for a problem with no Amuwa product.
 */
export function fixFor(p: Problem, services: string[], trade: string, used: Set<string>): { service: string; gain: string; family: FamilyId } | null {
  if (p.noProduct) return null;
  const free = (re: RegExp) => services.find(s => re.test(s) && !used.has(s));
  const text = `${p.detail ?? ''} ${p.line} ${p.found}`;
  const hit = p.service ?? ANSWERS.filter(([words]) => words.test(text)).map(([, product]) => free(product)).find(Boolean)
    ?? outcomesFor(trade).map(([, product]) => free(product)).find(Boolean);
  if (!hit) return null;
  used.add(hit);
  const gain = outcomeOf(trade, hit);
  return { service: shortName(hit), gain: gain === shortName(hit) ? '' : gain, family: familyOf(hit) };
}
