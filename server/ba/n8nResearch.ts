/**
 * Business Associate research in n8n ("Amuwa CRM — BA Business Research", a copy of the Customer Qualification research workflow).
 * The server starts exactly the job the BA asked for (ba_research_start), sends the business details to the n8n webhook, and n8n posts its
 * report back to /integrations/n8n/research (same shared secret, header `x-amuwa-research-secret`). The report is mapped here onto the report
 * the dashboard already shows (shared/contracts.ts BaResearchReport); nothing the n8n report does not contain is filled in.
 * The PC research worker (research-worker/) is kept for later, but is no longer started from here.
 */

import type { BaResearchReport, ResearchCompetitor, ResearchFinding, ResearchFindingKey, ResearchState } from '../../shared/contracts.js';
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
  if (checked && siteUrl) {
    const f = o(site.features);
    for (const [from, key] of FEATURES) { const st = FEATURE_STATE[str(f[from], 20)]; if (st) add(key, st, siteUrl, st === 'NOT_DETECTED' ? 'Not seen on the homepage.' : st === 'VERIFIED_PRESENT' ? 'Seen on the homepage.' : 'Could not be checked on the homepage.'); }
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

  // competitors: named by the research (direct, then related), then same-kind businesses nearby on the open map (not judged as rivals)
  const rival = (c: Obj, relevance?: 'direct' | 'adjacent'): ResearchCompetitor | null => {
    const name = str(c.name, 80) || str(c.listingName, 80);
    if (!name) return null;
    const website = url(c.website) ?? url(c.siteUrl);
    const unchecked: ResearchState = 'REQUIRES_CONFIRMATION';
    return { name, website, phone: null, sourceUrl: url(c.sourceUrl) ?? url(c.url), relevance, reason: str(c.compare, 200) || str(c.theyHave, 200) || null,
      signals: { website: website ? 'VERIFIED_PRESENT' : unchecked, booking: unchecked, whatsapp: unchecked, chat: unchecked, mobile: unchecked }, checkedAt: at };
  };
  const seen = new Set<string>();
  const items = [...arr(rep.competitors).map(c => rival(c, 'direct')), ...arr(rep.adjacentCompetitors).map(c => rival(c, 'adjacent')),
    ...arr(rep.nearby).map(c => { const r = rival(c); if (r) r.reason = `Same kind of business nearby on OpenStreetMap${num(c.distance) !== null ? `, about ${num(c.distance)} m away` : ''}.`; return r; })]
    .filter((x): x is ResearchCompetitor => !!x && !seen.has(x.name.toLowerCase()) && !!seen.add(x.name.toLowerCase())).slice(0, 10);
  const listOf = (v: unknown) => arr(v).map(c => ({ name: str(c.name, 80), reason: str(c.reason, 200) || null, sourceUrl: url(c.sourceUrl) ?? url(c.url) })).filter(c => c.name).slice(0, 10);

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
  return {
    business: { name: str(job.businessName, 120), category, city: str(job.city, 80) || null, website: siteUrl },
    identity: { confidence, evidence: idNotes.length ? idNotes : [confidence === 'UNCERTAIN' ? 'The business was not clearly found online: check the findings with the client.' : 'The business was found in the web search results.'] },
    competitors: {
      state: items.length ? 'VERIFIED_PRESENT' : 'NO_VERIFIED_RESULT', checkedAt: at, items,
      detail: items.length ? 'Named by the web research, then nearby businesses of the same kind from OpenStreetMap. Their channels were not checked: confirm before comparing.' : 'No competitor was found in the research.',
      screening: { applied: arr(rep.competitors).length + arr(rep.adjacentCompetitors).length > 0, note: str(o(rep.outcome).note, 300) || undefined },
      rejected: listOf(rep.rejectedCompetitors), reference: listOf(rep.nationalBrands)
    },
    ...(reviews ? { reviews } : {}),
    social: { instagramHandle: handle },
    findings, recommendations, toConfirm, suggestions, sources,
    summary: {
      headline: str(rep.headline, 160), text: str(rep.summary, 1200), researchedWith: str(rep.researchedWith, 120) || 'n8n web research',
      strengths: arr(rep.strengths).map(point).filter(p => p.title).slice(0, 8),
      opportunities: [...arr(rep.weaknesses), ...arr(rep.opportunities)].map(point).filter(p => p.title).slice(0, 10),
      unknowns: arr(rep.unknowns).map(point).filter(p => p.title).slice(0, 8),
      ratings
    }
  };
}
