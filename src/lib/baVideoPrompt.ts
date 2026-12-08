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

export interface VideoSettings {
  language: VideoLanguage;
  customLanguage: string;
  durationSec: number;
  style: string;
  voiceover: string;
  branding: 'minimal' | 'moderate';
  tone: string;
  intro: string;
  cta: string;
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

/** The defaults: Hinglish, cinematic, 100 seconds, minimal branding; every verified fact and opportunity, Confirmed competitors only, 3 products with AIQR always among them. */
export function defaultVideoSettings(report: BaResearchReport | null): VideoSettings {
  const o = videoOptions(report);
  return {
    language: 'hinglish', customLanguage: '', durationSec: 100, style: DEFAULT_STYLE, voiceover: 'Warm, calm, consultative narrator (Indian accent)',
    branding: 'minimal', tone: 'Professional, positive, consultative', intro: '', cta: '', requirements: '',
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
  const cta = s.cta.trim() || say(`Aaiye, ek chhota sa free demo dekhiye: ${name} ke liye yeh sab kaise kaam karega.`, `Let us show you a short free demo of how this would work for ${name}.`);
  const factLine = facts.length
    ? facts.slice(0, 3).map(f => f.label).join(', ')
    : '';

  const scenes: { title: string; visual: string; camera: string; voice: string; text: string; music: string; transition: string }[] = [
    { title: 'Every Business Has a Story',
      visual: `Illustrative, not the client's real footage: early morning in ${city || 'an Indian city'}, a ${who.en} getting ready to open, hands at work, warm light.`,
      camera: 'Slow push-in, shallow depth of field, soft lens flare.',
      voice: s.intro.trim() || say(`Har business ki ek kahani hoti hai. ${city ? `${city} mein, ` : ''}${name} bhi roz apne customers ke liye kuch khaas banata hai.`, `Every business has a story. ${city ? `In ${city}, ` : ''}${name} creates something special for its customers every day.`),
      text: name, music: 'Soft piano and warm strings, slow build.', transition: 'Light leak dissolve.' },
    { title: 'Your Business Today',
      visual: facts.length ? `Clean motion-graphic cards, one per verified fact, with the exact wording from VERIFIED FINDINGS (${facts.slice(0, 3).map(f => f.label).join(', ')}), each with a small "Source" tag. Illustrative background of a ${who.en}.` : `Illustrative ${who.en} interior, gentle movement; no numbers on screen.`,
      camera: 'Smooth lateral slide between cards.',
      voice: facts.length ? say(`Aaj ${name} ki pehchaan online bhi dikhti hai: ${factLine}.`, `Today ${name} is visible online too: ${factLine}.`) : say(`Public internet par ${name} ke baare mein abhi zyada jaankari nahi mili, isliye hum aapki kahani aapse sunna chahenge.`, `We found little public information about ${name} online, so we would love to hear your story from you.`),
      text: facts.slice(0, 2).map(f => f.label).join(' · ') || name, music: 'Strings continue, light percussion enters.', transition: 'Match cut to a phone screen.' },
    { title: 'The Changing Landscape',
      visual: `Illustrative: ${land.visual}`, camera: 'Over-the-shoulder phone shots, quick but calm cuts.',
      voice: say(land.hi, land.en), text: say('Customer pehle online milta hai', 'Customers meet you online first'), music: 'Tempo lifts slightly, modern pulse.', transition: 'Swipe transition like a phone scroll.' },
    { title: 'What Our Research Reveals',
      visual: 'A clean checklist animation: verified items get a soft tick; opportunities appear as open circles with a gentle glow (never a red cross).',
      camera: 'Top-down graphic, slow zoom.',
      voice: opps.length ? say(`Humari research mein kuch mauke dikhe: ${opps.map(x => x.label).join(', ')}. Jin pages ko humne padha, un par yeh nahi dikhe, isliye yeh aage badhne ke raaste hain, kami nahi.`, `Our research found a few opportunities: ${opps.map(x => x.label).join(', ')}. They were not seen on the pages we read, so they are ways to grow, not shortcomings.`)
        : say('Humari research ne aapki online presence ko dhyan se dekha; jo cheezein confirm nahi ho saki, unhe hum aapse milkar confirm karenge.', 'Our research looked carefully at your online presence; what we could not confirm, we will check with you.'),
      text: opps.length ? opps.slice(0, 3).map(x => x.label).join(' · ') : say('Research, sirf proof ke saath', 'Research, backed by sources'), music: 'Steady, thoughtful.', transition: 'Graphic wipe.' },
    { title: 'Competitors and Opportunities',
      visual: rivals.length ? `Simple map-style graphic with ${rivals.length} labelled pin${rivals.length === 1 ? '' : 's'} (${rivalNames.join(', ')}); no logos, no photos of their premises.` : 'Abstract map of the area with soft unnamed pins.',
      camera: 'Slow drone-style move over the map graphic.',
      voice: rivals.length && advantages.length
        ? say(`Aas-paas ke kuch ${who.hi}, jaise ${rivalNames.join(', ')}, ${advantages.slice(0, 2).map(a => a.label.toLowerCase()).join(' aur ')} jaise tareeke use karte hain. ${name} ke liye bhi yeh ek mauka hai.`, `Some nearby ${who.pl}, like ${rivalNames.join(', ')}, use ${advantages.slice(0, 2).map(a => a.label.toLowerCase()).join(' and ')}. That is an opportunity for ${name} too.`)
        : rivals.length ? say(`Aas-paas ${rivalNames.join(', ')} jaise ${who.hi} bhi customers tak online pahunch rahe hain.`, `Nearby, ${who.pl} like ${rivalNames.join(', ')} are also reaching customers online.`)
          : say(`Har area mein ${who.hi} ab online customers tak pahunchne ke naye tareeke dhoondh rahe hain.`, `In every area, ${who.pl} are finding new ways to reach customers online.`),
      text: rivals.length ? say('Aas-paas kya badal raha hai', 'What is changing nearby') : say('Naye mauke', 'New opportunities'), music: 'Building, hopeful.', transition: 'Map pin zooms into a bright frame.' },
    { title: 'Imagine Tomorrow',
      visual: `Illustrative future day at the ${who.en}: a phone lights up with a booking or enquiry, the owner smiles, smooth flow; label the scene "possibility".`,
      camera: 'Slow-motion push-in, golden light.',
      voice: say(`Sochiye, kal ${name} ke liye kaisa ho sakta hai: enquiries aasaani se aayein aur jawab time par jaaye. Yeh ek sambhavna hai, guarantee nahi; sahi tools ke saath yeh raasta aasaan ho sakta hai.`, `Imagine tomorrow for ${name}: enquiries arrive easily and are answered on time. This is a possibility, not a promise; the right tools can make the path easier.`),
      text: say('Kal ka ek sapna', 'A possible tomorrow'), music: 'Uplifting swell.', transition: 'Soft white flash.' },
    { title: 'Relevant Solutions by Amuwa',
      visual: products.length ? `One clean product card per solution (${products.map(p => p.label).join(', ')}), each showing a simple 3-step workflow animation; product UI may be shown as a generic illustration.` : 'Generic illustration of simple digital tools working together.',
      camera: 'Steady medium shots of each card.',
      voice: products.length ? say(`Amuwa ke ${products.map(p => p.label).join(', ')} isi safar mein madad kar sakte hain.`, `Amuwa's ${products.map(p => p.label).join(', ')} can help on this journey.`) : say('Amuwa aapke business ke hisaab se sahi digital tools chunne mein madad karta hai.', 'Amuwa helps choose the right digital tools for your business.'),
      text: products.map(p => p.label).join(' · ') || 'Amuwa', music: 'Confident, light.', transition: 'Card flip.' },
    { title: 'Your Next Chapter',
      visual: `Return to the warm ${who.en} scene from the opening, now at evening; a small, subtle Amuwa logo in a corner${s.branding === 'moderate' ? ' and a short end card with the Amuwa name' : ''}.`,
      camera: 'Slow pull-back to a wide shot.',
      voice: cta, text: say('Aapka agla chapter', 'Your next chapter'), music: 'Resolve to a soft final chord.', transition: 'Fade to white.' }
  ];

  const L: string[] = [];
  L.push(`TITLE: ${name}: ${say('Ek Business Journey', 'A Business Journey')}`);
  L.push(`BUSINESS: ${name}${city ? `, ${city}` : ''} (${cat})`);
  L.push(`LANGUAGE: ${languageName(s)}`);
  L.push(`DURATION: ${total} seconds (${fmt(total)})`);
  L.push(`STYLE: ${s.style.trim() || DEFAULT_STYLE}`);
  L.push(`AUDIENCE: The owner of ${name}, watching on a phone before a meeting with an Amuwa Business Associate.`);
  L.push(`TONE: ${s.tone.trim() || 'Professional, positive, consultative'}`);
  L.push(`VOICEOVER: ${s.voiceover.trim() || 'Warm, calm narrator'}`);
  L.push(`BRANDING: ${s.branding === 'minimal' ? 'Minimal: a small Amuwa logo only in the last scene; no logo elsewhere.' : 'Moderate: the Amuwa name in the last scene and a short end card; no logo elsewhere.'}`);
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
