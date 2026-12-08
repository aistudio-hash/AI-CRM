import type { BaResearchReport, ResearchCompetitor } from '../../shared/contracts';
import { comparable } from '../../shared/baCompetitors';
import { competitorAdvantagesOf, findingLabel } from './baResearch';

/**
 * "Personalized Business Journey Video" (8 Dec 2026): a prompt for a video tool, written by a fixed template from the stored research report only.
 * No paid call, no video service, nothing sent to the customer. Only verified, cited facts are stated; anything not detected is an opportunity,
 * anything unchecked is left out; no history, dates, revenue, customer numbers, testimonials or promised results are invented.
 */
export type VideoLanguage = 'hinglish' | 'english' | 'hindi' | 'marathi' | 'gujarati' | 'other';
export const VIDEO_LANGUAGES: { value: VideoLanguage; label: string }[] = [
  { value: 'hinglish', label: 'Hinglish' }, { value: 'english', label: 'English' }, { value: 'hindi', label: 'Hindi' },
  { value: 'marathi', label: 'Marathi' }, { value: 'gujarati', label: 'Gujarati' }, { value: 'other', label: 'Other' }
];
export const DEFAULT_STYLE = 'Cinematic Business Journey and Digital Growth Storytelling';

/** The few choices a Business Associate makes, as dropdowns (the owner, 8 Dec 2026: "they might not know the specifics"). Branding is always minimal. */
export const VIDEO_LENGTHS = [60, 90, 100, 120] as const;
export type VideoStyle = 'cinematic' | 'documentary' | 'premium' | 'energetic' | 'explainer';
export const VIDEO_STYLES: { value: VideoStyle; label: string; style: string; tone: string; music: string }[] = [
  { value: 'cinematic', label: 'Cinematic business journey (recommended)', style: DEFAULT_STYLE, tone: 'Professional, warm, consultative', music: 'piano and warm strings' },
  { value: 'documentary', label: 'Warm, real-life documentary', style: 'Warm documentary: natural light, everyday moments, handheld feel', tone: 'Honest, human, respectful', music: 'soft acoustic guitar' },
  { value: 'premium', label: 'Premium and elegant', style: 'Premium and elegant: slow motion, rich colours, clean frames', tone: 'Refined, confident, calm', music: 'elegant piano with light ambient pads' },
  { value: 'energetic', label: 'Modern and energetic', style: 'Modern and energetic: quick cuts, bold motion graphics, bright colours', tone: 'Upbeat, positive, friendly', music: 'light upbeat electronic' },
  { value: 'explainer', label: 'Simple and clear explainer', style: 'Simple explainer: clean motion graphics and icons, easy to follow', tone: 'Clear, friendly, helpful', music: 'light, neutral background music' }
];
export type VideoVoice = 'female' | 'male' | 'either';
export const VIDEO_VOICES: { value: VideoVoice; label: string; voice: string }[] = [
  { value: 'female', label: 'Warm female voice', voice: 'Warm, calm female narrator with an Indian accent' },
  { value: 'male', label: 'Warm male voice', voice: 'Warm, calm male narrator with an Indian accent' },
  { value: 'either', label: 'Either (video tool decides)', voice: 'Warm, calm narrator with an Indian accent' }
];
export type VideoSetting = 'workplace' | 'city' | 'customer' | 'studio';
/** The setting choices, worded for this business (all illustrative, never the client's real premises). */
export function videoSettingsFor(report: BaResearchReport | null): { value: VideoSetting; label: string }[] {
  const who = WHO[report ? industryOf(report) : 'general'].en, city = report?.business?.city?.trim();
  return [
    { value: 'workplace', label: `Inside a ${who} like theirs` },
    { value: 'city', label: city ? `Streets and shopfronts of ${city}` : 'Local streets and shopfronts' },
    { value: 'customer', label: "Customers' daily life and phone screens" },
    { value: 'studio', label: 'Clean studio with motion graphics' }
  ];
}

export interface VideoSettings {
  language: VideoLanguage;
  customLanguage: string;
  durationSec: number;
  style: VideoStyle;
  voice: VideoVoice;
  setting: VideoSetting;
  requirements: string;
  /** Ids from videoOptions: the facts, opportunities, competitors and products the video may use. */
  facts: string[];
  opportunities: string[];
  competitors: string[];
  products: string[];
}
export interface VideoOption { id: string; label: string; detail: string; url: string | null }
export interface VideoOptions { facts: VideoOption[]; opportunities: VideoOption[]; competitors: (VideoOption & { confidence: string })[]; products: VideoOption[] }

type Industry = 'salon' | 'clinic' | 'food' | 'realestate' | 'general';
export function industryOf(report: BaResearchReport): Industry {
  const t = [report.business?.category, report.competitors?.screening?.ownNiche, report.business?.name].filter(Boolean).join(' ').toLowerCase();
  if (/salon|hair|beauty|spa|barber|parlou?r|makeup|nail/.test(t)) return 'salon';
  if (/dent|clinic|doctor|hospital|eye|health|physio|derma|skin care|diagnostic/.test(t)) return 'clinic';
  if (/bak|cake|sweet|food|restaurant|cafe|café|cater|kitchen|dhaba|confection/.test(t)) return 'food';
  if (/real estate|property|propert|builder|realtor|developer|housing/.test(t)) return 'realestate';
  return 'general';
}
const WHO: Record<Industry, { hi: string; en: string; pl: string }> = {
  salon: { hi: 'salon', en: 'salon', pl: 'salons' }, clinic: { hi: 'clinic', en: 'clinic', pl: 'clinics' }, food: { hi: 'food business', en: 'food business', pl: 'food businesses' },
  realestate: { hi: 'real estate business', en: 'real estate business', pl: 'real estate businesses' }, general: { hi: 'business', en: 'business', pl: 'businesses' }
};
/** Scene 3: how the trade is changing. General context about the trade, never a claim about this client. */
const LANDSCAPE: Record<Industry, { hi: string; en: string; visual: string }> = {
  salon: { hi: 'Aaj customer salon chunne se pehle phone par reviews padhta hai, Instagram par kaam dekhta hai, aur appointment WhatsApp par poochta hai.',
    en: 'Today a customer reads reviews, looks at the work on Instagram and asks for an appointment on WhatsApp before choosing a salon.',
    visual: 'A customer scrolling hairstyle reels and salon reviews on a phone; a booking message being typed.' },
  clinic: { hi: 'Aaj patient clinic chunne se pehle Google par doctor aur reviews dhoondhta hai, aur appointment online ya WhatsApp par lena chahta hai.',
    en: 'Today a patient searches for the doctor and reviews on Google, and wants to book online or on WhatsApp, before choosing a clinic.',
    visual: 'A patient searching "clinic near me" on a phone; a calm reception desk with a calendar of appointments.' },
  food: { hi: 'Aaj customer order karne se pehle photos, ratings aur menu online dekhta hai, aur WhatsApp ya apps par order karna pasand karta hai.',
    en: 'Today a customer checks photos, ratings and the menu online, and likes to order on WhatsApp or an app, before buying.',
    visual: 'Close-ups of fresh food; a phone showing a menu and an order being placed.' },
  realestate: { hi: 'Aaj ghar dhoondhne wala pehle online listings, photos aur walkthrough videos dekhta hai, aur site visit WhatsApp par fix karta hai.',
    en: 'Today a home buyer looks at online listings, photos and walkthrough videos, and fixes a site visit on WhatsApp, before calling anyone.',
    visual: 'A family browsing property photos on a tablet; a map pin; a site-visit message.' },
  general: { hi: 'Aaj customer kisi bhi business se pehle online milta hai: Google par, Instagram par, WhatsApp par.',
    en: 'Today customers meet a business online first: on Google, on Instagram, on WhatsApp.',
    visual: 'A phone moving between a map listing, a social feed and a chat, in a local market setting.' }
};

/** Scene 6: what tomorrow could look like with each product, said about the business by name (a possibility, never a promise). */
const TOMORROW: Record<string, { hi: string; en: string }> = {
  AI_QR: { hi: 'counter par ek scan se customer review de, WhatsApp kare aur pay kare', en: 'one scan at the counter lets a customer leave a review, send a WhatsApp and pay' },
  AI_CRM: { hi: 'har enquiry aur har customer ka follow-up time par ho', en: 'every enquiry and every customer is followed up on time' },
  WHATSAPP_API: { hi: 'WhatsApp par jawab aur reminders apne aap jaayein', en: 'WhatsApp replies and reminders go out by themselves' },
  AI_CALLING: { hi: 'busy time par bhi har call ka jawab mile', en: 'every call is answered, even at the busiest hour' },
  APPOINTO: { hi: 'appointments online book hon aur reminders apne aap jaayein', en: 'appointments are booked online and reminders go out by themselves' },
  GBP_MANAGEMENT: { hi: 'Google listing hamesha updated rahe aur har review ka jawab jaaye', en: 'the Google listing stays up to date and every review gets a reply' },
  SOCIAL_MEDIA_MANAGEMENT: { hi: 'Instagram par regular posts aur reels aate rahein', en: 'regular posts and reels keep appearing on Instagram' },
  META_ADS_MANAGEMENT: { hi: 'naye customers ads se seedha WhatsApp par aayein', en: 'new customers arrive from ads straight into WhatsApp' },
  AI_WEBSITE: { hi: 'ek website services dikhaye aur enquiries le', en: 'a website shows the services and takes enquiries' }
};
/** The background the BA picked, as scene visuals (always illustrative). */
const SETTING_VISUAL: Record<VideoSetting, (who: string, city: string) => { open: string; close: string }> = {
  workplace: (who) => ({ open: `inside a ${who} much like theirs getting ready to open, hands at work, warm light`, close: `the same ${who} in the evening, calm and busy` }),
  city: (who, city) => ({ open: `the streets and shopfronts of ${city || 'an Indian city'} waking up, then the front of a ${who}`, close: `the same street at dusk, lights coming on` }),
  customer: (who) => ({ open: `a customer's morning: at home, on the move, phone in hand, thinking of a ${who}`, close: 'the customer smiling at a phone screen in the evening' }),
  studio: () => ({ open: 'a clean studio backdrop with soft light and simple motion graphics', close: 'the same studio backdrop with a soft glow' })
};

const SHARES = [0.2, 0.2, 0.1, 0.15, 0.1, 0.1, 0.1, 0.05]; // 40% journey and strengths, 25% research, 20% competitors and tomorrow, 10% products, 5% close
const OPP_KEYS = new Set(['website', 'booking', 'whatsapp', 'chat', 'ecommerce', 'contact_form', 'mobile', 'instagram', 'google_listing']);
const ORDER = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;

/** What the video may use, from the report as the BA sees it (pass the trusted report). */
export function videoOptions(report: BaResearchReport | null): VideoOptions {
  if (!report) return { facts: [], opportunities: [], competitors: [], products: [] };
  const facts: VideoOption[] = [];
  for (const f of report.findings) if (f.state === 'VERIFIED_PRESENT' && f.evidenceUrl) facts.push({ id: `finding:${f.key}`, label: findingLabel(f.key), detail: f.detail ?? 'Verified', url: f.evidenceUrl });
  (report.summary?.strengths ?? []).forEach((s, i) => { if (s.sourceUrl) facts.push({ id: `strength:${i}`, label: s.title, detail: s.detail, url: s.sourceUrl }); });
  (report.summary?.ratings ?? []).forEach((r, i) => { if (r.rating !== null && r.sourceUrl) facts.push({ id: `rating:${i}`, label: `${r.site} rating`, detail: `${r.rating} / 5${r.reviews !== null ? ` from ${r.reviews} reviews` : ''} (checked ${r.checkedOn})`, url: r.sourceUrl }); });
  const opportunities = report.findings
    .filter(f => OPP_KEYS.has(f.key) && (f.state === 'NOT_DETECTED' || (f.key === 'website' && f.state === 'NO_VERIFIED_RESULT')))
    .map(f => ({ id: `opp:${f.key}`, label: findingLabel(f.key), detail: f.key === 'website' ? 'No website was found in the search results.' : 'Not seen on the pages the research read.', url: f.evidenceUrl }));
  const items = (report.competitors?.state === 'VERIFIED_PRESENT' ? report.competitors.items : []).filter(comparable);
  const competitors = items.map((c: ResearchCompetitor) => ({ id: `rival:${c.name}`, label: c.name, confidence: c.confidence ?? 'LIKELY',
    detail: (c.confidenceEvidence ?? []).join(' ') || (c.reason ?? ''), url: c.sourceUrl }));
  const seen = new Set<string>();
  const products: VideoOption[] = [];
  for (const r of [...report.recommendations].sort((x, y) => ORDER[x.priority] - ORDER[y.priority])) {
    if (seen.has(r.serviceCode)) continue;
    seen.add(r.serviceCode);
    products.push({ id: `product:${r.serviceCode}`, label: r.serviceName, detail: r.problem, url: r.evidenceUrl });
  }
  for (const a of competitorAdvantagesOf(report)) if (a.serviceCode && a.serviceName && !seen.has(a.serviceCode)) {
    seen.add(a.serviceCode);
    products.push({ id: `product:${a.serviceCode}`, label: a.serviceName, detail: `Nearby businesses show: ${a.label}.`, url: a.evidence.find(e => e.url)?.url ?? null });
  }
  // pitched to every client (AIQR always), with no finding behind them
  for (const x of report.suggestions ?? []) if (!seen.has(x.serviceCode)) {
    seen.add(x.serviceCode);
    products.push({ id: `product:${x.serviceCode}`, label: x.serviceName, detail: x.discoveryQuestion ? x.why : 'Offered to every client (not based on a finding).', url: null });
  }
  return { facts, opportunities, competitors, products };
}

/** The defaults: Hinglish, cinematic, 100 seconds, warm female voice, inside a business like theirs (branding is always minimal); every verified fact and opportunity, Confirmed competitors only, 3 products with AIQR always among them. */
export function defaultVideoSettings(report: BaResearchReport | null): VideoSettings {
  const o = videoOptions(report);
  return {
    language: 'hinglish', customLanguage: '', durationSec: 100, style: 'cinematic', voice: 'female', setting: 'workplace', requirements: '',
    facts: o.facts.map(x => x.id), opportunities: o.opportunities.map(x => x.id),
    competitors: o.competitors.filter(c => c.confidence === 'CONFIRMED').map(c => c.id), products: defaultProducts(o.products)
  };
}

const AIQR = 'product:AI_QR';
/** AIQR first when the report offers it (the owner, 8 Dec 2026), then the best-backed products, 3 in all. */
const defaultProducts = (ps: VideoOption[]) => {
  const ids = ps.map(p => p.id);
  return ids.includes(AIQR) ? [AIQR, ...ids.filter(id => id !== AIQR).slice(0, 2)] : ids.slice(0, 3);
};

const LANGUAGE_NAME: Record<Exclude<VideoLanguage, 'other'>, string> = { hinglish: 'Hinglish (Hindi and English mixed, written in Roman script)', english: 'English (Indian English)', hindi: 'Hindi (Devanagari script)', marathi: 'Marathi (Devanagari script)', gujarati: 'Gujarati (Gujarati script)' };
export const languageName = (s: Pick<VideoSettings, 'language' | 'customLanguage'>) => s.language === 'other' ? (s.customLanguage.trim() || 'the language the Business Associate names') : LANGUAGE_NAME[s.language];
const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** Each scene's start and end in seconds, from the content balance; the last scene takes the rounding. */
export function sceneTimes(durationSec: number): [number, number][] {
  const total = Math.max(30, Math.min(300, Math.round(durationSec) || 100));
  let at = 0;
  return SHARES.map((s, i) => { const end = i === SHARES.length - 1 ? total : at + Math.max(2, Math.round(total * s)); const r: [number, number] = [at, end]; at = end; return r; });
}

/** The whole prompt, as text the BA can edit, copy and save. Deterministic: the same report and settings give the same text. */
export function buildVideoPrompt(report: BaResearchReport, s: VideoSettings): string {
  const o = videoOptions(report);
  const pick = <T extends { id: string }>(xs: T[], ids: string[]) => xs.filter(x => ids.includes(x.id));
  const facts = pick(o.facts, s.facts), opps = pick(o.opportunities, s.opportunities), rivals = pick(o.competitors, s.competitors);
  const products = pick(o.products, s.products).slice(0, 3);
  const recOf = (id: string) => report.recommendations.find(r => `product:${r.serviceCode}` === id) ?? (report.suggestions ?? []).find(x => `product:${x.serviceCode}` === id);
  const ind = industryOf(report), who = WHO[ind], land = LANDSCAPE[ind];
  const name = report.business?.name || 'this business';
  const city = report.business?.city || '';
  const cat = report.business?.category || who.en;
  const hinglish = s.language === 'hinglish';
  const say = (hi: string, en: string) => (hinglish ? hi : en);
  const times = sceneTimes(s.durationSec);
  const total = times[times.length - 1][1];
  const rivalNames = rivals.map(r => r.label);
  const advantages = competitorAdvantagesOf(report).filter(a => a.evidence.some(e => rivalNames.includes(e.name)));
  const st = VIDEO_STYLES.find(x => x.value === s.style) ?? VIDEO_STYLES[0];
  const voiceLine = (VIDEO_VOICES.find(x => x.value === s.voice) ?? VIDEO_VOICES[0]).voice;
  const setting = SETTING_VISUAL[s.setting] ? s.setting : 'workplace';
  const bg = SETTING_VISUAL[setting](who.en, city);
  const settingLabel = videoSettingsFor(report).find(x => x.value === setting)!.label;
  const cta = say(`Aaiye, ek chhota sa free demo dekhiye: ${name} ke liye yeh sab kaise kaam karega.`, `Let us show you a short free demo of how this would work for ${name}.`);

  // the personal details the research verified (only the facts the BA kept, each with its source below)
  const rating = facts.filter(f => f.id.startsWith('rating:')).map(f => report.summary?.ratings?.[Number(f.id.slice(7))]).find(r => r && r.rating !== null);
  const handle = facts.find(f => f.id === 'finding:instagram')?.detail.match(/@[A-Za-z0-9_.]+/)?.[0];
  const strengths = facts.filter(f => f.id.startsWith('strength:')).map(f => f.label);
  const channels = facts.filter(f => f.id.startsWith('finding:') && f.id !== 'finding:instagram').map(f => f.label);
  const highlights = [
    rating && say(`${rating.site} par ${rating.rating} star${rating.reviews !== null ? `, ${rating.reviews} reviews ke saath` : ''}`, `${rating.rating} stars on ${rating.site}${rating.reviews !== null ? ` from ${rating.reviews} reviews` : ''}`),
    handle && say(`Instagram par ${handle}`, `${handle} on Instagram`),
    channels.length > 0 && channels.slice(0, 3).join(', ')
  ].filter((x): x is string => !!x);
  const futures = products.map(p => TOMORROW[p.id.slice('product:'.length)]).filter(Boolean).slice(0, 2);

  const scenes: { title: string; visual: string; camera: string; voice: string; text: string; music: string; transition: string }[] = [
    { title: 'Every Business Has a Story',
      visual: `Illustrative, not the client's real footage: early morning, ${bg.open}.`,
      camera: 'Slow push-in, shallow depth of field, soft lens flare.',
      voice: say(`Har business ki ek kahani hoti hai. ${city ? `${city} mein, ` : ''}${name} roz apne customers ke liye kuch khaas banata hai.${strengths[0] ? ` ${name} ki khaasiyat: ${strengths[0]}.` : ''}`,
        `Every business has a story. ${city ? `In ${city}, ` : ''}${name} creates something special for its customers every day.${strengths[0] ? ` What sets ${name} apart: ${strengths[0]}.` : ''}`),
      text: name, music: `Soft ${st.music}, slow build.`, transition: 'Light leak dissolve.' },
    { title: 'Your Business Today',
      visual: facts.length ? `Clean motion-graphic cards, one per verified fact, with the exact wording from VERIFIED FINDINGS (${[rating ? `${rating.site} rating` : '', handle ?? '', ...channels.slice(0, 2)].filter(Boolean).join(', ')}), each with a small "Source" tag, over the chosen setting.` : 'The chosen setting, gentle movement; no numbers on screen.',
      camera: 'Smooth lateral slide between cards.',
      voice: highlights.length ? say(`Aaj ${name} online bhi saaf dikhta hai: ${highlights.join('; ')}.${strengths[1] ? ` Aur ${strengths[1]}.` : ''}`, `Today ${name} stands out online too: ${highlights.join('; ')}.${strengths[1] ? ` And ${strengths[1]}.` : ''}`)
        : say(`Public internet par ${name} ke baare mein abhi zyada jaankari nahi mili, isliye hum aapki kahani aapse sunna chahenge.`, `We found little public information about ${name} online, so we would love to hear your story from you.`),
      text: rating ? `${rating.rating}★ · ${rating.site}` : (handle ?? channels.slice(0, 2).join(' · ')) || name, music: 'Strings continue, light percussion enters.', transition: 'Match cut to a phone screen.' },
    { title: 'The Changing Landscape',
      visual: `Illustrative: ${land.visual}`, camera: 'Over-the-shoulder phone shots, quick but calm cuts.',
      voice: say(land.hi, land.en), text: say('Customer pehle online milta hai', 'Customers meet you online first'), music: 'Tempo lifts slightly, modern pulse.', transition: 'Swipe transition like a phone scroll.' },
    { title: 'What Our Research Reveals',
      visual: 'A clean checklist animation: verified items get a soft tick; opportunities appear as open circles with a gentle glow (never a red cross).',
      camera: 'Top-down graphic, slow zoom.',
      voice: opps.length ? say(`${name} ke liye humari research mein kuch mauke dikhe: ${opps.map(x => x.label).join(', ')}. Jin pages ko humne padha, un par yeh nahi dikhe, isliye yeh aage badhne ke raaste hain, kami nahi.`, `For ${name}, our research found a few opportunities: ${opps.map(x => x.label).join(', ')}. They were not seen on the pages we read, so they are ways to grow, not shortcomings.`)
        : say(`Humari research ne ${name} ki online presence ko dhyan se dekha; jo cheezein confirm nahi ho saki, unhe hum aapse milkar confirm karenge.`, `Our research looked carefully at ${name}'s online presence; what we could not confirm, we will check with you.`),
      text: opps.length ? opps.slice(0, 3).map(x => x.label).join(' · ') : say('Research, sirf proof ke saath', 'Research, backed by sources'), music: 'Steady, thoughtful.', transition: 'Graphic wipe.' },
    { title: 'Competitors and Opportunities',
      visual: rivals.length ? `Simple map-style graphic${city ? ` of ${city}` : ''} with ${rivals.length} labelled pin${rivals.length === 1 ? '' : 's'} (${rivalNames.join(', ')}) and ${name} at the centre; no logos, no photos of their premises.` : `Abstract map${city ? ` of ${city}` : ''} with ${name} at the centre and soft unnamed pins around it.`,
      camera: 'Slow drone-style move over the map graphic.',
      voice: rivals.length && advantages.length
        ? say(`Aas-paas ke kuch ${who.hi}, jaise ${rivalNames.join(', ')}, ${advantages.slice(0, 2).map(a => a.label.toLowerCase()).join(' aur ')} jaise tareeke use karte hain. ${name} ke liye bhi yeh ek mauka hai.`, `Some nearby ${who.pl}, like ${rivalNames.join(', ')}, use ${advantages.slice(0, 2).map(a => a.label.toLowerCase()).join(' and ')}. That is an opportunity for ${name} too.`)
        : rivals.length ? say(`Aas-paas ${rivalNames.join(', ')} jaise ${who.hi} bhi customers tak online pahunch rahe hain.`, `Nearby, ${who.pl} like ${rivalNames.join(', ')} are also reaching customers online.`)
          : say(`${city ? `${city} mein` : 'Har area mein'} ${who.hi} ab online customers tak pahunchne ke naye tareeke dhoondh rahe hain.`, `${city ? `In ${city}, ` : 'Everywhere, '}${who.pl} are finding new ways to reach customers online.`),
      text: rivals.length ? say('Aas-paas kya badal raha hai', 'What is changing nearby') : say('Naye mauke', 'New opportunities'), music: 'Building, hopeful.', transition: 'Map pin zooms into a bright frame.' },
    { title: 'Imagine Tomorrow',
      visual: `Illustrative future day for ${name}, ${bg.close}: ${futures.length ? futures.map(f => f.en).join('; ') : 'a phone lights up with a booking or enquiry, the owner smiles'}; label the scene "possibility".`,
      camera: 'Slow-motion push-in, golden light.',
      voice: say(`Sochiye, kal ${name} mein ${futures.length ? futures.map(f => f.hi).join(', aur ') : 'enquiries aasaani se aayein aur jawab time par jaaye'}. Yeh ek sambhavna hai, guarantee nahi.`,
        `Imagine tomorrow at ${name}: ${futures.length ? futures.map(f => f.en).join(', and ') : 'enquiries arrive easily and are answered on time'}. This is a possibility, not a promise.`),
      text: say('Kal ka ek sapna', 'A possible tomorrow'), music: 'Uplifting swell.', transition: 'Soft white flash.' },
    { title: 'Relevant Solutions by Amuwa',
      visual: products.length ? `One clean product card per solution (${products.map(p => p.label).join(', ')}), each showing a simple 3-step workflow animation with ${name}'s name on the screen; product UI may be shown as a generic illustration.` : 'Generic illustration of simple digital tools working together.',
      camera: 'Steady medium shots of each card.',
      voice: products.length ? say(`${name} ke liye Amuwa ke ${products.map(p => p.label).join(', ')} is safar ko aasaan bana sakte hain.`, `For ${name}, Amuwa's ${products.map(p => p.label).join(', ')} can make this journey easier.`) : say(`Amuwa ${name} ke liye sahi digital tools chunne mein madad karta hai.`, `Amuwa helps ${name} choose the right digital tools.`),
      text: products.map(p => p.label).join(' · ') || 'Amuwa', music: 'Confident, light.', transition: 'Card flip.' },
    { title: 'Your Next Chapter',
      visual: `Return to the opening: ${bg.close}; a small, subtle Amuwa logo in a corner.`,
      camera: 'Slow pull-back to a wide shot.',
      voice: cta, text: say(`${name}: aapka agla chapter`, `${name}: your next chapter`), music: 'Resolve to a soft final chord.', transition: 'Fade to white.' }
  ];

  const L: string[] = [];
  L.push(`TITLE: ${name}: ${say('Ek Business Journey', 'A Business Journey')}`);
  L.push(`BUSINESS: ${name}${city ? `, ${city}` : ''} (${cat})`);
  L.push(`LANGUAGE: ${languageName(s)}`);
  L.push(`DURATION: ${total} seconds (${fmt(total)})`);
  L.push(`STYLE: ${st.style}`);
  L.push(`SETTING: ${settingLabel} (illustrative, never the client's real premises)`);
  L.push(`AUDIENCE: The owner of ${name}, watching on a phone before a meeting with an Amuwa Business Associate.`);
  L.push(`TONE: ${st.tone}`);
  L.push(`VOICEOVER: ${voiceLine}`);
  L.push('BRANDING: Minimal: a small Amuwa logo only in the last scene; no logo elsewhere.');
  if (!['hinglish', 'english'].includes(s.language)) L.push(`LANGUAGE NOTE: Write every voiceover line and on-screen text in ${languageName(s)}. The voiceover lines below are an English draft: keep their meaning, facts and names exactly; add nothing.`);
  L.push('');
  L.push(`NARRATIVE: A cinematic journey from the everyday work of ${name} to what our research verified online, how the ${who.en} trade is changing, the opportunities nearby, and how a few Amuwa solutions could help. Respectful and consultative: the business is the hero, Amuwa is a guide. Content balance: about 40% journey and strengths, 25% research and digital presence, 20% competitors and opportunities, 10% Amuwa solutions, 5% closing.`);
  L.push('');
  L.push('SCENES');
  scenes.forEach((sc, i) => {
    const [a, b] = times[i];
    L.push(`Scene ${i + 1}: ${sc.title} (${fmt(a)}-${fmt(b)}, ${b - a} s)`);
    L.push(`- Visuals: ${sc.visual}`);
    L.push(`- Camera: ${sc.camera}`);
    L.push(`- Voiceover: "${sc.voice}"`);
    L.push(`- On-screen text: ${sc.text}`);
    L.push(`- Music: ${sc.music}`);
    L.push(`- Transition: ${sc.transition}`);
    L.push('');
  });
  L.push('VERIFIED FINDINGS (the only facts the video may state about the business)');
  L.push(...(facts.length ? facts.map(f => `- ${f.label}: ${f.detail} [source: ${f.url}]`) : ['- None selected. State no facts about the business beyond its name, trade and city.']));
  L.push('');
  L.push('OPPORTUNITIES (not seen in the research; present them as opportunities, never as something the business lacks or does wrong)');
  L.push(...(opps.length ? opps.map(x => `- ${x.label}: ${x.detail}`) : ['- None selected.']));
  L.push('');
  L.push('COMPETITOR COMPARISON (name only these businesses; no logos, photos or ratings of them)');
  if (rivals.length) {
    L.push(...rivals.map(r => `- ${r.label} (${r.confidence.toLowerCase()})${r.detail ? `: ${r.detail}` : ''}${r.url ? ` [source: ${r.url}]` : ''}`));
    for (const a of advantages.slice(0, 4)) L.push(`- Seen at ${a.evidence.filter(e => rivalNames.includes(e.name)).map(e => e.name).join(', ')}: ${a.label}${a.kind === 'ask' ? ' (the client\'s own side was not checked: an opportunity to ask about, not a gap)' : ''}.`);
  } else L.push('- None selected: do not name any other business.');
  L.push('');
  L.push('AMUWA SOLUTIONS (2-3, from the Amuwa catalogue)');
  if (products.length) for (const p of products) {
    // a suggestion saved before 8 Dec 2026 has no talking points: name the product and claim nothing about the client
    const found = recOf(p.id), r = found && ('findingKey' in found || found.discoveryQuestion) ? found : undefined;
    L.push(`- ${p.label}`);
    if (!r && found) L.push('  Why it fits: Amuwa offers it to every business of this kind; describe simply what it does, with no claim about this business.');
    else {
      L.push(`  Why it fits: ${r?.why ?? p.detail}`);
      L.push(`  Problem it solves: ${r?.problem ?? p.detail}`);
    }
    if (r?.demoFeature) L.push(`  How it works (show as a simple workflow): ${r.demoFeature}`);
    if (r?.benefit) L.push(`  Value (a possibility, not a promise): ${r.benefit}`);
  } else L.push('- None selected: describe Amuwa only as a team that helps choose digital tools.');
  L.push('');
  L.push(`CALL TO ACTION: ${cta} (an invitation to a demo; no pressure, no price, no deadline).`);
  L.push('');
  const sources = [...new Set([...facts, ...opps, ...rivals, ...products].map(x => x.url).filter((u): u is string => !!u))];
  L.push('SOURCE REFERENCES (for the editor; do not show links in the video)');
  L.push(...(sources.length ? sources.map(u => `- ${u}`) : ['- None.']));
  L.push('');
  L.push('RULES (must follow)');
  L.push(
    '- Use only the facts above. Never invent history, a founding year, years in business, revenue, customer or patient numbers, awards, team size or quotes.',
    '- Never show or state a rating, review count or follower number that is not listed above with its source.',
    '- Never say the business lacks, misses or fails at something; things not found are opportunities.',
    '- Never promise or guarantee growth, sales, bookings or rankings.',
    '- No testimonials, reviews or customer quotes, real or invented; no aggressive or fear-based selling.',
    '- No phone numbers, addresses, personal names, prices, notes or anything from the CRM other than what is written here.',
    '- All people, places and premises shown are illustrative: never present them as the client\'s real shop, staff, customers or footage, and do not imitate the client\'s or a competitor\'s logo.',
    '- Keep the Amuwa branding as stated under BRANDING.'
  );
  if (s.requirements.trim()) { L.push(''); L.push('EXTRA REQUIREMENTS FROM THE BUSINESS ASSOCIATE'); L.push(s.requirements.trim()); }
  return L.join('\n');
}
