/**
 * BA competitor comparison (8 Dec 2026), used by the server when it stores an n8n report and by the research page.
 * One rule decides "the client lacks it": the client's own check ran and did not see it. Anything that could not be checked on the client's
 * side is "ask the client", never a gap (owner's rule: unavailable or unverified information is not proof that a feature is missing).
 */
import type { BaResearchReport, ResearchCompareKey, ResearchCompetitor, ResearchCompetitorAdvantage, ResearchState } from './contracts.js';

export const COMPARE_COLUMNS: { key: ResearchCompareKey; label: string }[] = [
  { key: 'website', label: 'Website' }, { key: 'booking', label: 'Online booking' }, { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'chat', label: 'Chatbot / live chat' }, { key: 'ecommerce', label: 'Online shop' }, { key: 'instagram', label: 'Instagram' },
  { key: 'google_listing', label: 'Google listing' }, { key: 'mobile', label: 'Mobile friendly' }
];

/** A competitor's state for one feature; features an older report did not record are "to confirm". */
export function signalOf(c: Pick<ResearchCompetitor, 'signals' | 'moreSignals'>, key: ResearchCompareKey): ResearchState {
  if (key === 'ecommerce' || key === 'instagram' || key === 'google_listing') return c.moreSignals?.[key] ?? 'REQUIRES_CONFIRMATION';
  return c.signals[key] ?? 'REQUIRES_CONFIRMATION';
}

type ReportPart = Pick<BaResearchReport, 'findings' | 'competitors' | 'reviews' | 'social'>;

/** The client's own state for one feature (the same finding keys; "to confirm" when it was not looked at). */
export const clientStateOf = (report: Pick<BaResearchReport, 'findings'>, key: ResearchCompareKey): ResearchState =>
  report.findings.find(f => f.key === key)?.state ?? 'REQUIRES_CONFIRMATION';

/** True only when the client's check ran and found nothing: no website found, or a feature not detected on pages that were read. */
export function clientLacks(report: Pick<BaResearchReport, 'findings'>, key: ResearchCompareKey): boolean {
  const s = clientStateOf(report, key);
  return key === 'website' ? s === 'NO_VERIFIED_RESULT' : s === 'NOT_DETECTED';
}

/** Competitors that count: judged direct (or not judged, older reports), and not a bare map listing. */
export const comparable = (i: ResearchCompetitor) => i.relevance !== 'adjacent' && i.confidence !== 'UNVERIFIED';

// what each advantage points to: an Amuwa service (crm_services code) and a question the BA can ask the client
const PITCH: Record<ResearchCompetitorAdvantage['key'], { label: string; service: string; question: string }> = {
  website: { label: 'Own website', service: 'AI_WEBSITE', question: 'Where do new customers find you today, and do they ever ask for a website?' },
  booking: { label: 'Online appointment booking', service: 'APPOINTO', question: 'How do customers book an appointment today, and how much time does that take?' },
  whatsapp: { label: 'WhatsApp button', service: 'WHATSAPP_API', question: 'Do customers already message you on WhatsApp, and who answers them?' },
  chat: { label: 'Chatbot or live chat', service: 'AI_CALLING', question: 'What happens to a call or message that arrives when nobody is free?' },
  ecommerce: { label: 'Online shop or payments', service: 'AI_WEBSITE', question: 'Do customers ask to buy or pay online, and how do you take those orders today?' },
  instagram: { label: 'Instagram account', service: 'SOCIAL_MEDIA_MANAGEMENT', question: 'Does the business have an Instagram account, and who posts on it?' },
  google_listing: { label: 'Google listing', service: 'GBP_MANAGEMENT', question: 'Do you manage a Google listing today, and who replies to reviews?' },
  mobile: { label: 'Mobile-friendly website', service: 'AI_WEBSITE', question: 'Have customers said your website is hard to use on a phone?' },
  google_rating: { label: 'Higher Google rating', service: 'GBP_MANAGEMENT', question: 'How do you ask happy customers for a Google review today?' },
  instagram_followers: { label: 'More Instagram followers', service: 'SOCIAL_MEDIA_MANAGEMENT', question: 'Who posts for the business today, and how often?' }
};

/**
 * What competitors verifiably have that the client lacks ("gap") or may lack ("ask": the client's side was not checked), each with the
 * competitors and their evidence, an Amuwa service from the catalogue (null when the catalogue does not have it) and a question for the client.
 * Numbers (Google rating, Instagram followers) count only when both sides have a sourced figure.
 */
export function competitorAdvantages(report: ReportPart, catalogue: { code: string; name: string }[]): ResearchCompetitorAdvantage[] {
  const items = (report.competitors?.state === 'VERIFIED_PRESENT' ? report.competitors.items : []).filter(comparable);
  const names = new Map(catalogue.map(c => [c.code, c.name]));
  const out: ResearchCompetitorAdvantage[] = [];
  const push = (key: ResearchCompetitorAdvantage['key'], kind: 'gap' | 'ask', ev: ResearchCompetitorAdvantage['evidence']) => {
    const p = PITCH[key];
    out.push({ key, kind, label: p.label, competitors: ev.map(e => e.name), evidence: ev, serviceCode: names.has(p.service) ? p.service : null, serviceName: names.get(p.service) ?? null, question: p.question });
  };
  for (const { key } of COMPARE_COLUMNS) {
    const has = items.filter(i => signalOf(i, key) === 'VERIFIED_PRESENT');
    if (!has.length || clientStateOf(report, key) === 'VERIFIED_PRESENT') continue;
    push(key, clientLacks(report, key) ? 'gap' : 'ask', has.map(i => ({ name: i.name, url: i.signalEvidence?.[key] ?? (key === 'website' ? i.website : null), detail: null })));
  }
  const own = report.reviews?.origin === 'google' ? report.reviews : null;
  if (own?.rating != null) {
    const ahead = items.filter(i => i.google?.rating != null && i.google.rating >= (own.rating as number) + 0.2);
    if (ahead.length) push('google_rating', 'gap', ahead.map(i => ({ name: i.name, url: i.google?.url ?? null, detail: `${i.google?.rating} / 5${i.google?.reviews != null ? ` from ${i.google.reviews} reviews` : ''}; client ${own.rating} / 5` })));
  }
  const ownFollowers = report.social?.instagramFollowers;
  if (ownFollowers != null && ownFollowers > 0) {
    const ahead = items.filter(i => i.instagram?.followers != null && i.instagram.followers >= ownFollowers * 1.5);
    if (ahead.length) push('instagram_followers', 'gap', ahead.map(i => ({ name: i.name, url: i.instagram?.url ?? null, detail: `${i.instagram?.followersText || i.instagram?.followers} followers; client ${ownFollowers}` })));
  }
  // verified gaps first, then what to ask about
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'gap' ? -1 : 1));
}
