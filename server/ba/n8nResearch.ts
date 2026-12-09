/**
 * Business Associate research in n8n ("Amuwa CRM — BA Business Research", a copy of the Customer Qualification research workflow).
 * The server starts exactly the job the BA asked for (ba_research_start), sends the business details to the n8n webhook, and n8n posts its
 * report back to /integrations/n8n/research (same shared secret, header `x-amuwa-research-secret`). The report is mapped here onto the report
 * the dashboard already shows (shared/contracts.ts BaResearchReport); nothing the n8n report does not contain is filled in.
 * The PC research worker (research-worker/) is kept for later, but is no longer started from here.
 */

import type { BaResearchReport, ResearchCompareKey, ResearchCost, ResearchCompetitor, ResearchFinding, ResearchFindingKey, ResearchState } from '../../shared/contracts.js';
import { competitorAdvantages } from '../../shared/baCompetitors.js';
import { recommend } from './researchRecommend.js';

export interface N8nResearchConfig { webhookUrl: string; secret: string; callbackUrl: string }

/** Null unless all three settings are present: research then refuses to start (fail closed, ADR-0009). */
export function n8nResearchConfig(env: Record<string, string | undefined> = process.env): N8nResearchConfig | null {
  const webhookUrl = env.N8N_RESEARCH_WEBHOOK_URL?.trim() ?? '', secret = env.N8N_RESEARCH_SECRET?.trim() ?? '', callbackUrl = env.N8N_RESEARCH_CALLBACK_URL?.trim() ?? '';
  if (!/^https:\/\//.test(webhookUrl) || !/^https:\/\//.test(callbackUrl) || secret.length < 24) return null;
  return { webhookUrl, secret, callbackUrl };
}

/** What ba_research_start returns: the job and what the research may be told about the client (no phone number, no requirements text). */
export interface ResearchStart { jobId: string; contactId: string; business: string | null; category: string | null; city: string | null; address: string | null; scopeWebsite: string | null; retry: boolean }

// the n8n workflow's own business types; anything else is "other" with the CRM category kept as free text
const TYPES: [RegExp, string][] = [
  [/fashion|cloth|garment|boutique|saree|apparel|textile|footwear/i, 'fashion'], [/auto|car|bike|motor|vehicle|garage/i, 'automobile'],
  [/food|restaurant|cafe|bakery|cake|sweet|caterer|hotel|dhaba|bar\b|kitchen/i, 'food'], [/jewel/i, 'jewellery'],
  [/salon|spa\b|beauty|parlou?r|barber|unisex/i, 'salon'], [/real ?estate|property|builder|realty/i, 'realestate'],
  [/clinic|dent|doctor|hospital|physio|diagnostic|health|medical/i, 'clinic'], [/coach|tutor|class|academy|institute|school/i, 'coaching']
];
export const businessTypeOf = (category: string | null) => TYPES.find(([re]) => re.test(category ?? ''))?.[1] ?? 'other';

/** The webhook body: the n8n workflow's input contract plus the CRM job id it must send back. English, so the report reads like the rest of the CRM. */
export function n8nRequestBody(s: ResearchStart) {
  return {
    crmJobId: s.jobId,
    businessName: (s.business ?? '').slice(0, 120), city: (s.city ?? '').slice(0, 80), website: (s.scopeWebsite ?? '').slice(0, 200),
    businessType: businessTypeOf(s.category), category: (s.category ?? '').slice(0, 60), address: (s.address ?? '').slice(0, 200), language: 'en'
  };
}

/** Sends the job to n8n. Returns null when n8n accepted it, else the reason to store on the failed job. Never throws. */
export async function sendToN8n(cfg: N8nResearchConfig, s: ResearchStart, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(cfg.webhookUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-amuwa-research-secret': cfg.secret },
      body: JSON.stringify({ ...n8nRequestBody(s), callbackUrl: cfg.callbackUrl }), signal: AbortSignal.timeout(15_000)
    });
    const body = await res.json().catch(() => null) as { ok?: boolean; reason?: string; error?: string } | null;
    if (res.ok && body?.ok) return null;
    return `The research service did not start: ${String(body?.error || body?.reason || `answer ${res.status}`).slice(0, 200)}`;
  } catch {
    return 'The research service could not be reached. Try again in a few minutes.';
  }
}

// ---- the n8n report -> the dashboard's report ------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') as Obj[] : []);
const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const url = (v: unknown): string | null => { const s = str(v, 500); try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; } };
const GOOGLE = /(^|\.)google\.[a-z.]+$|^maps\.app\.goo\.gl$|^g\.page$/;
const isGoogle = (u: string | null) => { try { return !!u && GOOGLE.test(new URL(u).hostname); } catch { return false; } };

// the n8n homepage checks that have a finding of the same meaning here ("social" and "call" have none; "chat" is not checked by n8n and is left out)
const FEATURES: [string, ResearchFindingKey][] = [['whatsapp', 'whatsapp'], ['booking', 'booking'], ['form', 'contact_form'], ['ordering', 'ecommerce'], ['phoneFit', 'mobile']];
// "unknown" is to confirm with the client, not a failed check: n8n has no partial retry, so the page must not offer "Retry failed checks" for it
const FEATURE_STATE: Record<string, ResearchState> = { seen: 'VERIFIED_PRESENT', not_seen: 'NOT_DETECTED', unknown: 'REQUIRES_CONFIRMATION' };

// the audit's channel checks (n8n/ba-research/engine.mjs BA_CHANNELS) by the finding they answer
const CHANNEL_OF: Partial<Record<ResearchFindingKey, string>> = { booking: 'channel.booking', whatsapp: 'channel.whatsapp', chat: 'channel.chat', ecommerce: 'channel.shop' };
// an audit status as a research state; NOT_AVAILABLE / NOT_CHECKED (thin page, robots.txt, no answer) are never "not detected"
const AUDIT_STATE: Record<string, ResearchState> = { PASS: 'VERIFIED_PRESENT', NOT_FOUND: 'NOT_DETECTED', FAIL: 'NOT_DETECTED', WARNING: 'REQUIRES_CONFIRMATION', NOT_AVAILABLE: 'UNABLE_TO_VERIFY', NOT_CHECKED: 'REQUIRES_CONFIRMATION' };
type AuditCheck = { state: ResearchState; url: string | null; observed: string; explanation: string };
type AuditSubject = Map<string, AuditCheck> & { siteUrl?: string | null; reachable?: boolean; reason?: string };

/** The audit's subjects by id ("own", then the competitors' ids), each a map of check id -> state. Empty for reports without an audit. */
function auditSubjects(raw: unknown): Map<string, AuditSubject> {
  const out = new Map<string, AuditSubject>();
  for (const s of arr(o(raw).subjects)) {
    const m: AuditSubject = new Map();
    for (const c of arr(s.checks)) { const st = AUDIT_STATE[str(c.status, 20)]; if (st) m.set(str(c.id, 40), { state: st, url: url(c.sourceUrl), observed: str(c.observed, 120), explanation: str(c.explanation, 200) }); }
    m.siteUrl = url(s.siteUrl); m.reachable = s.reachable === true; m.reason = str(s.notCheckedReason, 200) || m.get('site')?.explanation || '';
    out.set(str(s.id, 20), m);
  }
  return out;
}

const LEVEL: Record<string, ResearchCompetitor['confidence']> = { Confirmed: 'CONFIRMED', Likely: 'LIKELY', Unverified: 'UNVERIFIED' };

export interface N8nJobEcho { businessName?: string; city?: string; website?: string; category?: string }

/** Maps the n8n report (the Customer Qualification research JSON) onto BaResearchReport. Recommendations come from the CRM's own rules and catalogue. */
export function mapN8nReport(raw: unknown, job: N8nJobEcho, catalogue: { code: string; name: string }[], nowIso: string): BaResearchReport {
  const rep = o(raw);
  const at = str(rep.retrievedAt, 40) || nowIso;
  const findings: ResearchFinding[] = [];
  const add = (key: ResearchFindingKey, state: ResearchState, evidenceUrl: string | null, detail: string | null) => findings.push({ key, state, evidenceUrl, detail, checkedAt: at });

  // website
  const site = o(rep.website), siteUrl = url(site.url), siteStatus = str(site.status, 40), checked = site.checked === true;
  if (checked && siteUrl) add('website', 'VERIFIED_PRESENT', siteUrl, 'Website opened and read by the research.');
  else if (siteStatus === 'blocked') add('website', 'ACCESS_RESTRICTED', siteUrl, str(site.failure) || 'The website did not allow the check.');
  else if (siteStatus === 'unreachable' || siteStatus === 'error') add('website', 'UNABLE_TO_VERIFY', siteUrl, str(site.failure) || 'The website could not be read.');
  else if (siteUrl) add('website', 'REQUIRES_CONFIRMATION', siteUrl, 'A website was found but could not be confirmed as this business.');
  else add('website', 'NO_VERIFIED_RESULT', null, 'No website of the business was found in the web search results.');
  // the website audit (BA engine, 8 Dec 2026): up to 3 pages of the client and of each competitor, the channels seen on them
  const audit = auditSubjects(rep.audit);
  const ownAudit = audit.get('own');
  if (checked && siteUrl) {
    const f = o(site.features);
    for (const [from, key] of FEATURES) {
      const st = FEATURE_STATE[str(f[from], 20)];
      const a = ownAudit && CHANNEL_OF[key] ? ownAudit.get(CHANNEL_OF[key]) : undefined;
      // seen on any page read wins; "not seen" needs the homepage check (or, with none, the audit) to have looked
      if (a?.state === 'VERIFIED_PRESENT') add(key, 'VERIFIED_PRESENT', a.url ?? siteUrl, `Seen on the website${a.observed ? ` (${a.observed})` : ''}.`);
      else if (st) add(key, st, siteUrl, st === 'NOT_DETECTED' ? `Not seen on ${a?.state === 'NOT_DETECTED' ? 'the pages read' : 'the homepage'}.` : st === 'VERIFIED_PRESENT' ? 'Seen on the homepage.' : 'Could not be checked on the homepage.');
      else if (a) add(key, a.state, siteUrl, a.state === 'NOT_DETECTED' ? 'Not seen on the pages read.' : 'Could not be checked on the website.');
    }
    // chat: only the audit looks for chat widgets
    const chat = ownAudit?.get('channel.chat');
    if (chat) add('chat', chat.state, chat.url ?? siteUrl, chat.state === 'VERIFIED_PRESENT' ? `Seen on the website${chat.observed ? ` (${chat.observed})` : ''}.` : chat.state === 'NOT_DETECTED' ? 'No chat widget seen on the pages read.' : 'Could not be checked on the website.');
  }

  // Instagram: an account the client's website links to is theirs; one found only by search is to confirm with the client
  const ig = o(rep.instagram), handle = str(ig.handle, 40).replace(/^@/, '') || null;
  const igUrl = url(ig.sourceUrl) ?? (handle ? `https://www.instagram.com/${handle}/` : null);
  const followers = str(ig.followersText, 40) || (num(ig.followers) !== null ? `${num(ig.followers)} followers` : '');
  if (handle && (ig.linkedFromWebsite === true || str(ig.handleSource) === 'website')) add('instagram', 'VERIFIED_PRESENT', igUrl, `@${handle}${followers ? `, ${followers}` : ''} (linked from the client's website).`);
  else if (handle) add('instagram', 'REQUIRES_CONFIRMATION', igUrl, `Possible account @${handle}${followers ? `, ${followers}` : ''}: found by a web search, confirm it with the client.`);
  else add('instagram', 'REQUIRES_CONFIRMATION', null, 'No Instagram account was found in the search results. Ask the client for the handle.');

  // listings and ratings: Google ones as the Google listing; ratings on other sites (Zomato, Justdial...) are kept with their source
  const listings = arr(o(rep.presence).listings);
  const ratings = listings.filter(l => num(l.rating) !== null && url(l.sourceUrl)).slice(0, 8).map(l => ({
    site: str(l.site, 40) || 'Web', rating: num(l.rating), reviews: num(l.reviews), sourceUrl: url(l.sourceUrl) as string, checkedOn: str(l.checkedOn, 10) || at.slice(0, 10), branch: str(l.branch, 80) || null
  }));
  const g = listings.find(l => isGoogle(url(l.sourceUrl)));
  if (g) add('google_listing', 'VERIFIED_PRESENT', url(g.sourceUrl), `Google listing found${num(g.rating) !== null ? `: ${num(g.rating)} / 5${num(g.reviews) !== null ? ` from ${num(g.reviews)} reviews` : ''}` : ''}.`);
  else add('google_listing', 'REQUIRES_CONFIRMATION', null, 'The Google listing was not in the search results. Open Google Reviews to check it by hand.');
  const reviews = g && num(g.rating) !== null
    ? { state: 'VERIFIED_PRESENT' as const, origin: 'google' as const, rating: num(g.rating), count: num(g.reviews), evidenceUrl: url(g.sourceUrl), detail: `${num(g.rating)} / 5${num(g.reviews) !== null ? `, ${num(g.reviews)} reviews` : ''} (last checked ${str(g.checkedOn, 10) || at.slice(0, 10)}).`, checkedAt: at }
    : undefined;

  // competitors: screened by the n8n engine (direct, then related), each with its own website audit and the cited Instagram / Google pages.
  // A side that could not be checked stays "to confirm"; nothing is marked missing without a check that looked.
  const rival = (c: Obj, relevance: 'direct' | 'adjacent'): ResearchCompetitor | null => {
    const name = str(c.name, 80) || str(c.listingName, 80);
    if (!name) return null;
    const website = url(c.website) ?? url(c.siteUrl);
    const a = audit.get(str(c.id, 20)), ba = o(c.ba), cig = o(c.instagram), cg = o(c.google);
    const unchecked: ResearchState = 'REQUIRES_CONFIRMATION';
    const evidence: NonNullable<ResearchCompetitor['signalEvidence']> = {};
    const from = (id: string, key: ResearchCompareKey): ResearchState => {
      const x = a?.get(id);
      if (!x) return unchecked;
      if (x.state === 'VERIFIED_PRESENT' && x.url) evidence[key] = x.url;
      return x.state;
    };
    // the website: read (present), refused or unreachable (not a verdict), none found by the research (no verified result)
    let siteState: ResearchState = website ? 'VERIFIED_PRESENT' : unchecked;
    let note: string | null = null;
    if (a) {
      if (!website) siteState = 'NO_VERIFIED_RESULT';
      else if (a.reachable) { siteState = 'VERIFIED_PRESENT'; evidence.website = website; }
      else { siteState = /robots|allow/i.test(a.reason ?? '') ? 'ACCESS_RESTRICTED' : 'UNABLE_TO_VERIFY'; note = a.reason || 'The website could not be read.'; }
    }
    const igUrl = url(cig.url) ?? url(c.instagramUrl);
    const igLink = a?.get('link.instagram');
    const instagram: ResearchState = igUrl ? 'VERIFIED_PRESENT' : igLink?.state === 'VERIFIED_PRESENT' ? 'VERIFIED_PRESENT' : unchecked;
    if (instagram === 'VERIFIED_PRESENT') evidence.instagram = igUrl ?? igLink?.url ?? undefined;
    const gUrl = url(cg.url) ?? (str(c.platform, 20) === 'Google' ? url(c.sourceUrl) : null);
    const gLink = a?.get('link.google');
    const google: ResearchState = gUrl ? 'VERIFIED_PRESENT' : gLink?.state === 'VERIFIED_PRESENT' ? 'VERIFIED_PRESENT' : unchecked;
    if (google === 'VERIFIED_PRESENT') evidence.google_listing = gUrl ?? gLink?.url ?? undefined;
    const viewport = a?.get('mobile.viewport');
    const followers = num(c.instagramFollowers) ?? num(cig.followers);
    return {
      name, website, phone: null, sourceUrl: url(c.sourceUrl) ?? url(c.url) ?? url(ba.mapUrl), relevance,
      reason: str(ba.reason, 200) || str(c.compare, 200) || str(c.theyHave, 200) || null, note,
      signals: { website: siteState, booking: website && a ? from('channel.booking', 'booking') : unchecked, whatsapp: website && a ? from('channel.whatsapp', 'whatsapp') : unchecked,
        chat: website && a ? from('channel.chat', 'chat') : unchecked, mobile: website && viewport ? (viewport.state === 'VERIFIED_PRESENT' ? 'VERIFIED_PRESENT' : viewport.state === 'NOT_DETECTED' ? 'NOT_DETECTED' : unchecked) : unchecked },
      moreSignals: { ecommerce: website && a ? from('channel.shop', 'ecommerce') : unchecked, instagram, google_listing: google },
      signalEvidence: evidence,
      ...(LEVEL[str(ba.level, 20)] ? { confidence: LEVEL[str(ba.level, 20)] } : {}),
      confidenceEvidence: Array.isArray(ba.evidence) ? ba.evidence.map(e => str(e, 160)).filter(Boolean).slice(0, 5) : [],
      distanceM: num(ba.distance), specialty: str(ba.specialty, 60) || null,
      instagram: igUrl || followers !== null ? { handle: str(cig.handle, 40) || null, url: igUrl, followers, followersText: str(c.instagramFollowersText, 40) || str(cig.followersText, 40) || null, posts: num(cig.posts) } : null,
      google: gUrl || num(cg.rating) !== null ? { url: gUrl, rating: num(cg.rating), reviews: num(cg.reviews) } : null,
      checkedAt: at
    };
  };
  const seen = new Set<string>();
  const items = [...arr(rep.competitors).map(c => rival(c, 'direct')), ...arr(rep.adjacentCompetitors).map(c => rival(c, 'adjacent'))]
    .filter((x): x is ResearchCompetitor => !!x && !seen.has(x.name.toLowerCase()) && !!seen.add(x.name.toLowerCase())).slice(0, 10);
  const listOf = (v: unknown) => arr(v).map(c => ({ name: str(c.name, 80), reason: str(c.reason, 200) || null, sourceUrl: url(c.sourceUrl) ?? url(c.url) })).filter(c => c.name).slice(0, 10);
  // the open map's nearby places no page confirmed: listed, never compared (older engine: the plain "nearby" list, all unverified)
  const nearbyRaw = Array.isArray(rep.unverifiedNearby) ? arr(rep.unverifiedNearby) : arr(rep.nearby);
  const nearby = nearbyRaw.map(c => ({ name: str(c.name, 80), distanceM: num(c.distance), sourceUrl: url(c.sourceUrl), website: url(c.website),
    confidence: str(c.level, 20) === 'Likely' ? 'LIKELY' as const : 'UNVERIFIED' as const,
    evidence: Array.isArray(c.evidence) ? c.evidence.map(e => str(e, 160)).filter(Boolean).slice(0, 4) : [`Same kind of business on OpenStreetMap${num(c.distance) !== null ? `, about ${num(c.distance)} m away` : ''}; not confirmed by any web page.`] }))
    .filter(c => c.name && !seen.has(c.name.toLowerCase())).slice(0, 6);
  const audited = items.some(i => i.moreSignals && audit.has('own'));

  // identity
  const id = o(rep.identity), idStatus = str(id.status, 30);
  const confidence = idStatus === 'verified' ? (checked ? 'CONFIRMED' : 'LIKELY') : 'UNCERTAIN';
  const idNotes = (Array.isArray(id.note) ? id.note : [id.note]).map(n => str(n, 300)).filter(Boolean);

  const sources = arr(rep.evidence).map(e => ({ url: url(e.url), title: str(e.title, 200) || null, provider: str(e.platform, 40) || 'Web search', checkedAt: str(e.retrievedAt, 40) || at }))
    .filter((s): s is { url: string; title: string | null; provider: string; checkedAt: string } => !!s.url).slice(0, 30);
  const evidenceUrl = new Map(arr(rep.evidence).map(e => [str(e.id, 10), url(e.url)]));
  const point = (x: Obj) => ({ title: str(x.title, 120), detail: str(x.detail, 400),
    sourceUrl: url(x.sourceUrl) ?? (Array.isArray(x.evidenceIds) ? x.evidenceIds.map(i => evidenceUrl.get(str(i, 10))).find(Boolean) ?? null : null) });

  const category = job.category?.trim() || null;
  const { recommendations, toConfirm, suggestions } = recommend(findings, catalogue, category);
  const ownSpecialty = str(rep.ownSpecialty, 60) || null;
  const competitors: NonNullable<BaResearchReport['competitors']> = {
    state: items.length ? 'VERIFIED_PRESENT' : 'NO_VERIFIED_RESULT', checkedAt: at, items,
    detail: !items.length ? 'No competitor in the same trade and area could be confirmed.'
      : audited ? `Screened for the same trade${ownSpecialty ? ` (${ownSpecialty.toLowerCase()})` : ''} and area; each website was read where one was found. A feature that could not be checked stays "to confirm".`
      : 'Named by the web research. Their channels were not checked: confirm before comparing.',
    screening: { applied: items.length > 0, note: str(o(rep.outcome).note, 300) || undefined, ...(ownSpecialty ? { ownNiche: ownSpecialty } : {}) },
    rejected: listOf(rep.rejectedCompetitors), reference: listOf(rep.nationalBrands), nearby, ownSpecialty
  };
  // the client's Instagram followers count only when the account is confirmed (linked from its website) and the number is cited
  const ownFollowers = handle && (ig.linkedFromWebsite === true || str(ig.handleSource) === 'website') && url(ig.sourceUrl) ? num(ig.followers) : null;
  const social = { instagramHandle: handle, ...(ownFollowers !== null ? { instagramFollowers: ownFollowers } : {}) };
  // a website not confirmed as this business proves nothing about the client: every advantage is then a question, not a gap
  competitors.advantages = competitorAdvantages({ findings, competitors, reviews, social }, catalogue).map(a => (confidence === 'UNCERTAIN' ? { ...a, kind: 'ask' as const } : a));
  return {
    business: { name: str(job.businessName, 120), category, city: str(job.city, 80) || null, website: siteUrl },
    identity: { confidence, evidence: idNotes.length ? idNotes : [confidence === 'UNCERTAIN' ? 'The business was not clearly found online: check the findings with the client.' : 'The business was found in the web search results.'] },
    competitors,
    ...(reviews ? { reviews } : {}),
    social,
    findings, recommendations, toConfirm, suggestions, sources,
    summary: {
      headline: str(rep.headline, 160), text: str(rep.summary, 1200), researchedWith: str(rep.researchedWith, 120) || 'n8n web research',
      strengths: arr(rep.strengths).map(point).filter(p => p.title).slice(0, 8),
      opportunities: [...arr(rep.weaknesses), ...arr(rep.opportunities)].map(point).filter(p => p.title).slice(0, 10),
      unknowns: arr(rep.unknowns).map(point).filter(p => p.title).slice(0, 8),
      ratings
    },
    ...researchCost(rep.cost)
  };
}

/** The n8n cost record (8 Dec 2026): an estimate from the API's token counts, kept for the owner's cost checks. Absent on older reports. */
function researchCost(v: unknown): { cost?: ResearchCost } {
  const c = o(v), s = o(c.search), w = o(c.writing);
  const total = num(c.totalInr);
  if (total === null) return {};
  const n = (x: unknown) => num(x) ?? 0;
  return { cost: {
    totalInr: total, budgetInr: num(c.budgetInr), reservedInr: num(c.reservedInr), inrPerUsd: num(c.inrPerUsd), withinBudget: c.withinBudget === true,
    searches: n(c.searches), searchesAllowed: num(c.searchesAllowed), writer: str(c.writer, 120) || null, models: (Array.isArray(c.models) ? c.models : []).map(m => str(m, 80)).filter(Boolean).slice(0, 4),
    search: { inputTokens: n(s.inputTokens), outputTokens: n(s.outputTokens), searchInr: n(s.searchInr), readingInr: n(s.readingInr) },
    writing: c.writing ? { inputTokens: n(w.inputTokens), outputTokens: n(w.outputTokens), cacheWriteTokens: n(w.cacheWriteTokens), inr: n(w.inr) } : null
  } };
}
