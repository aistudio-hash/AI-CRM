import type { BaResearchGoogle, BaResearchJob, BaResearchReport, ResearchCompareKey, ResearchCompetitorAdvantage, ResearchFindingKey, ResearchState } from '../../shared/contracts';
import { clientLacks, clientStateOf, COMPARE_COLUMNS, competitorAdvantages, signalOf } from '../../shared/baCompetitors';

/** Wording of a research state. "Not detected" only ever means "not seen where we looked"; it never says the client has none. */
export const STATE_TEXT: Record<ResearchState, string> = {
  VERIFIED_PRESENT: 'Verified present',
  NOT_DETECTED: 'Not detected',
  NO_VERIFIED_RESULT: 'No verified result found',
  UNABLE_TO_VERIFY: 'Unable to verify',
  ACCESS_RESTRICTED: 'Access restricted',
  NOT_APPLICABLE: 'Not applicable',
  REQUIRES_CONFIRMATION: 'Requires manual confirmation'
};

const LABELS: Record<ResearchFindingKey, string> = {
  website: 'Website', instagram: 'Instagram', google_listing: 'Google Business Profile', social_activity: 'Social media activity',
  booking: 'Online appointment booking', whatsapp: 'WhatsApp contact', chat: 'Chatbot or live chat', ads_pixel: 'Advertising or analytics tag',
  ecommerce: 'Online shop or payments', contact_form: 'Contact form', mobile: 'Mobile friendly'
};
export const findingLabel = (k: ResearchFindingKey): string => LABELS[k];

/** Everything a full run looks for. */
const EXPECTED = Object.keys(LABELS) as ResearchFindingKey[];
const NO_VERDICT: ResearchState[] = ['UNABLE_TO_VERIFY', 'ACCESS_RESTRICTED', 'REQUIRES_CONFIRMATION'];

/** How much of what a run looks for reached a verdict (found, not detected, none found or not applicable). Unchecked items do not count. */
export function completeness(report: BaResearchReport | null): { resolved: number; total: number; percent: number } {
  const resolved = new Set((report?.findings ?? []).filter(f => !NO_VERDICT.includes(f.state)).map(f => f.key)).size;
  return { resolved, total: EXPECTED.length, percent: Math.round((resolved / EXPECTED.length) * 100) };
}

/** A competitor the niche rules called direct, or one from an older report that was not judged. A "related" business is a reference, not a competitor. */
const isCompetitor = (i: { relevance?: 'direct' | 'adjacent' }) => i.relevance !== 'adjacent';
const competitorsValue = (report: BaResearchReport | null): string => {
  const c = report?.competitors;
  if (!c) return 'Not researched yet';
  return c.state === 'VERIFIED_PRESENT' ? String(c.items.filter(isCompetitor).length) : STATE_TEXT[c.state];
};

/** The rating or review count, only from a stored reading, always saying where it came from. */
const reviewsValue = (report: BaResearchReport | null, part: 'rating' | 'count'): string => {
  const r = report?.reviews;
  if (!r) return 'Not researched yet';
  const v = r[part];
  if (v === null) return STATE_TEXT[r.state === 'VERIFIED_PRESENT' ? 'REQUIRES_CONFIRMATION' : r.state];
  return `${part === 'rating' ? `${v} / 5` : v} (${r.origin === 'website' ? "stated on the client's website" : 'on Google'})`;
};

export interface SummaryCard { label: string; value: string; tone: 'good' | 'gap' | 'neutral' }
const NONE = 'Not researched yet';

/** The top cards. A value appears only when a stored finding backs it; a figure with no stored source (rating, reviews, competitors) stays "not researched yet". */
export function summaryCards(report: BaResearchReport | null, lastResearched?: string | null): SummaryCard[] {
  const state = (k: ResearchFindingKey) => report?.findings.find(f => f.key === k)?.state;
  const fromState = (k: ResearchFindingKey, present: string, none: string): SummaryCard['value'] => {
    const s = state(k);
    if (!s) return NONE;
    return s === 'VERIFIED_PRESENT' ? present : s === 'NO_VERIFIED_RESULT' ? none : STATE_TEXT[s];
  };
  const tone = (v: string): SummaryCard['tone'] => (v === 'Found' || v === 'Available' ? 'good' : v === NONE ? 'neutral' : /^(No verified|Not detected)/.test(v) ? 'gap' : 'neutral');
  const websiteV = fromState('website', 'Found', 'No verified website found');
  const instagramV = fromState('instagram', 'Found', 'No verified profile found');
  const c = completeness(report);
  return [
    { label: 'Website', value: websiteV, tone: tone(websiteV) },
    { label: 'Instagram', value: instagramV, tone: tone(instagramV) },
    { label: 'Google rating', value: reviewsValue(report, 'rating'), tone: 'neutral' },
    { label: 'Google reviews', value: reviewsValue(report, 'count'), tone: 'neutral' },
    { label: 'Competitors identified', value: competitorsValue(report), tone: 'neutral' },
    { label: 'Digital opportunities', value: report ? String(report.recommendations.length) : NONE, tone: 'neutral' },
    { label: 'Research completeness', value: report ? `${c.resolved} of ${c.total} client checks (${c.percent}%)` : NONE, tone: 'neutral' },
    { label: 'Last researched', value: lastResearched ?? NONE, tone: 'neutral' }
  ];
}

/** A job waiting more than 5 minutes means no research worker is picking it up (it runs on a computer outside the CRM). */
export function workerOfflineSuspected(job: (Pick<BaResearchJob, 'status' | 'createdAt'> & { startedAt?: string | null }) | null, nowMs: number = Date.now()): boolean {
  if (!job) return false;
  if (job.status === 'QUEUED') return nowMs - Date.parse(job.createdAt) > 5 * 60_000;
  // n8n research takes about a minute; one still running after 15 minutes did not report back
  return job.status === 'IN_PROGRESS' && !!job.startedAt && nowMs - Date.parse(job.startedAt) > 15 * 60_000;
}

export { COMPARE_COLUMNS };
export interface ComparisonRow { name: string; isClient: boolean; link: string | null; note: string | null; cells: ResearchState[] }

/** The comparison table: the client first, then each competitor from the stored lookup. Null when no competitors were stored. A column nobody checked is "to confirm", never a gap. */
export function comparisonTable(report: BaResearchReport | null): { columns: typeof COMPARE_COLUMNS; rows: ComparisonRow[] } | null {
  const c = report?.competitors;
  if (!report || !c || c.state !== 'VERIFIED_PRESENT' || !c.items.length) return null;
  return {
    columns: COMPARE_COLUMNS,
    rows: [
      { name: 'This client', isClient: true, link: report.findings.find(f => f.key === 'website')?.evidenceUrl ?? null, note: null, cells: COMPARE_COLUMNS.map(x => clientStateOf(report, x.key)) },
      ...c.items.map(i => ({ name: i.relevance === 'adjacent' ? `${i.name} (related business)` : i.name, isClient: false, link: i.website, note: i.note ?? null, cells: COMPARE_COLUMNS.map(x => signalOf(i, x.key)) }))
    ]
  };
}

const INSIGHT_WORDS: Partial<Record<ResearchCompareKey, string>> = { booking: 'online appointment booking', whatsapp: 'a WhatsApp contact', chat: 'a chatbot or live chat', ecommerce: 'an online shop or payments' };

/** Plain sentences, each backed by stored checks: where competitors whose website could be read show something that was not detected on the client's pages. */
export function competitorInsights(report: BaResearchReport | null): string[] {
  const c = report?.competitors;
  if (!report || !c || c.state !== 'VERIFIED_PRESENT') return [];
  const readable = c.items.filter(i => isCompetitor(i) && i.confidence !== 'UNVERIFIED' && i.signals.website === 'VERIFIED_PRESENT');
  const out: string[] = [];
  for (const key of Object.keys(INSIGHT_WORDS) as ResearchCompareKey[]) {
    if (!clientLacks(report, key)) continue;
    const checked = readable.filter(i => signalOf(i, key) === 'VERIFIED_PRESENT' || signalOf(i, key) === 'NOT_DETECTED');
    const present = checked.filter(i => signalOf(i, key) === 'VERIFIED_PRESENT');
    if (present.length) out.push(`${present.length} of ${checked.length} competitors whose website could be checked show ${INSIGHT_WORDS[key]}. It was not detected on this client's pages.`);
  }
  return out;
}

/**
 * What competitors have that the client lacks (gap) or may lack (ask), worked out again from the report as shown (pass the trusted report),
 * so a report saved before this existed gets it too. Service names come from what the report already stored (its advantages and recommendations).
 */
export function competitorAdvantagesOf(report: BaResearchReport | null): ResearchCompetitorAdvantage[] {
  if (!report) return [];
  const names = new Map<string, string>();
  for (const a of report.competitors?.advantages ?? []) if (a.serviceCode && a.serviceName) names.set(a.serviceCode, a.serviceName);
  for (const r of report.recommendations) names.set(r.serviceCode, r.serviceName);
  for (const s of report.suggestions ?? []) names.set(s.serviceCode, s.serviceName);
  return competitorAdvantages(report, [...names].map(([code, name]) => ({ code, name })));
}

/** The checks that could not be reached and are worth trying again: findings that were Unable to verify, a failed competitor lookup, and competitor websites that did not answer.
 *  Restricted, "requires confirmation" and "no website listed" are not failures a retry would fix. */
export function failedChecks(report: BaResearchReport | null): string[] {
  if (!report) return [];
  const out = report.findings.filter(f => f.state === 'UNABLE_TO_VERIFY').map(f => findingLabel(f.key));
  const c = report.competitors;
  if (c?.state === 'UNABLE_TO_VERIFY') out.push('Competitor lookup');
  for (const i of c?.items ?? []) if (i.website && i.signals.website === 'UNABLE_TO_VERIFY') out.push(`Competitor website: ${i.name}`);
  return out;
}

const GOOGLE_HOST = /^(g\.page|maps\.app\.goo\.gl|goo\.gl|(www\.|maps\.|search\.)?google\.[a-z.]+)$/;
/**
 * Where the BA opens the Google listing to read its rating, review count and reviews by hand: the listing link the client's own website gave, otherwise the official
 * Google Maps search link (Maps URLs) for the business name and city. Nothing is read from Google; the figures stay "requires manual confirmation" until the BA checks.
 */
export function googleReviewsLink(report: BaResearchReport | null): string | null {
  const name = (report?.business?.name ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!report || !name) return null;
  const own = report.findings.find(f => f.key === 'google_listing')?.evidenceUrl;
  try { const u = new URL(own ?? ''); if (u.protocol === 'https:' && GOOGLE_HOST.test(u.hostname)) return u.toString(); } catch { /* not a link: use the search */ }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, report.business?.city].filter(Boolean).join(' '))}`;
}

/** The place ID in a Google Maps link the research worker built from Google Places (only place IDs are stored), or null. */
export function placeIdOf(url: string | null | undefined): string | null {
  const m = /^https:\/\/www\.google\.com\/maps\/place\/\?q=place_id:([A-Za-z0-9_-]{10,300})$/.exec(String(url ?? ''));
  return m ? m[1] : null;
}
/** Does this report name places by Google place ID (their details are shown live, with "Google Maps" attribution)? */
export function usesGooglePlaces(report: BaResearchReport | null): boolean {
  const c = report?.competitors;
  return !!report && (!!report.business?.googlePlaceId || [...(c?.items ?? []), ...(c?.rejected ?? []), ...(c?.reference ?? [])].some(x => !!placeIdOf(x.sourceUrl)));
}
/**
 * The report for display with Google's live details filled in: the names of businesses found on Google Maps (stored by place ID only) and the
 * client's Google rating and review count. Nothing here is saved. A place Google did not answer for is shown as "Google Maps listing".
 */
export function withGoogleDetails(report: BaResearchReport | null, google: BaResearchGoogle | null): BaResearchReport | null {
  if (!report || !usesGooglePlaces(report)) return report;
  const places = google?.places ?? {};
  const named = <T extends { name: string; sourceUrl: string | null }>(x: T): T => { const id = placeIdOf(x.sourceUrl); return id && !x.name ? { ...x, name: places[id]?.name || 'Google Maps listing' } : x; };
  const c = report.competitors;
  const competitors = c ? { ...c, items: c.items.map(named), rejected: c.rejected?.map(named), reference: c.reference?.map(named) } : c;
  const own = report.business?.googlePlaceId ? places[report.business.googlePlaceId] : undefined;
  const reviews = own && report.reviews && (own.rating !== null || own.reviewCount !== null)
    ? { ...report.reviews, state: 'VERIFIED_PRESENT' as const, origin: 'google' as const, rating: own.rating, count: own.reviewCount, evidenceUrl: own.mapsUrl,
        detail: `${own.rating !== null ? `${own.rating} stars` : 'No rating yet'}${own.reviewCount !== null ? ` from ${own.reviewCount.toLocaleString('en-IN')} reviews` : ''} on Google Maps${own.name ? ` (${own.name}${own.address ? `, ${own.address}` : ''})` : ''}, read live just now.` }
    : report.reviews;
  return { ...report, competitors, reviews };
}

/** Everything read from the client's website, or reached through a link on it (Instagram, Google listing). */
const FROM_SITE = new Set<ResearchFindingKey>(['website', 'booking', 'whatsapp', 'chat', 'ecommerce', 'contact_form', 'mobile', 'ads_pixel', 'instagram', 'google_listing', 'social_activity']);

/**
 * The report as the BA may use it. When the website loaded but is not confirmed as this business (identity UNCERTAIN), nothing read from it, or reached
 * through it, is a fact about the client: each such finding becomes "Requires manual confirmation" with what was seen, a rating the site stated is dropped,
 * and the website is the first thing to confirm. Every view and the pitch read this, so no screen states another business's facts as the client's.
 */
export function trustedReport(report: BaResearchReport | null): BaResearchReport | null {
  if (!report || report.identity?.confidence !== 'UNCERTAIN') return report;
  if (report.findings.find(f => f.key === 'website')?.state !== 'VERIFIED_PRESENT') return report;
  const findings = report.findings.map(f => (FROM_SITE.has(f.key) && f.state !== 'REQUIRES_CONFIRMATION' && !(f.key === 'google_listing' && placeIdOf(f.evidenceUrl))
    ? { ...f, state: 'REQUIRES_CONFIRMATION' as const, detail: `Seen on a website not confirmed as this business: ${f.detail ?? STATE_TEXT[f.state]}` }
    : f));
  const reviews = report.reviews?.origin === 'website' ? { ...report.reviews, state: 'REQUIRES_CONFIRMATION' as const, rating: null, count: null } : report.reviews;
  return { ...report, findings, reviews, toConfirm: [...new Set<ResearchFindingKey>(['website', ...report.toConfirm])] };
}
