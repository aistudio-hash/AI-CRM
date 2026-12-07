// Runs one claimed research job: reports each real stage, stops the moment the person cancels, and always ends the job with a stored result or a plain failure.
// All outside calls (database, browser, rules) are passed in, so this file holds only the order of work and the wording of the outcome.
import { categoryFilters, comparisonSignals, tradeFromName } from './competitors.mjs';
import { identityCheck, screenCompetitors } from './cq.mjs';
import { planReuse } from './reuse.mjs';
import { googleFromWebsite, socialLinks } from './social.mjs';

export const STAGES = ['Identifying business', 'Analyzing website', 'Reading social media and reviews', 'Researching competitors', 'Identifying digital opportunities', 'Generating final report'];
export const RETRY_STAGES = ['Reading saved research', 'Retrying website check', 'Retrying social media check', 'Retrying competitor checks', 'Identifying digital opportunities', 'Generating final report'];
const MAX_COMPARE = 4;   // competitor websites opened per job: keeps one job to a few minutes
// COMPLETED when every step ran, even when it found nothing (those findings stay in the report as "to confirm"). PARTIAL only when a website or
// service did not answer, so the BA knows a later retry may find more; the note names what failed.
const FAILED_PART = { website: 'the website', instagram: 'Instagram', google_listing: 'the Google listing' };
export function outcome(report) {
  const failed = new Set();
  for (const f of report?.findings ?? []) if (f.state === 'UNABLE_TO_VERIFY') failed.add(FAILED_PART[f.key] ?? 'parts of the website check');
  if (report?.reviews?.state === 'UNABLE_TO_VERIFY') failed.add('Google reviews');
  if (report?.competitors?.state === 'UNABLE_TO_VERIFY') failed.add('competitors');
  return failed.size ? { status: 'PARTIAL', note: `Could not be checked this time because a website or service did not answer: ${[...failed].join(', ')}. Run the research again later; everything else was researched.` } : { status: 'COMPLETED', note: null };
}
const finishWith = async (finish, jobId, report) => { const o = outcome(report); return (await finish(jobId, o.status, report, o.note)) ? o.status : 'CANCELLED'; };
/** Google's terms allow only the place ID to be stored: a business found on Google Maps is kept by its link (built from the place ID), never by its name. */
const fromGoogle = url => /^https:\/\/www\.google\.com\/maps\/place\/\?q=place_id:/.test(String(url ?? ''));
const SOURCE_TITLE = { google_places: 'Google Maps', openstreetmap: 'OpenStreetMap (open map data)' };
const CRASH = 'The research could not be completed. Please try again.';

/** The website on file as an address, or null when it is not usable. A bare "smile.example" gets https://. */
const websiteUrl = raw => {
  const t = String(raw ?? '').trim();
  if (!t) return { none: true };
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  try { return new URL(url).hostname.includes('.') ? { url } : { bad: true, url }; } catch { return { bad: true, url }; }
};

const UNABLE = 'UNABLE_TO_VERIFY';
// What a page check can report: these findings come from reading the client's own website.
const PAGE_KEYS = new Set(['website', 'booking', 'whatsapp', 'chat', 'ecommerce', 'contact_form', 'mobile', 'ads_pixel']);
/**
 * Recommendations rest only on pages that are this business's. When the website loaded but is not confirmed as this business (identity UNCERTAIN),
 * what its pages show is kept on screen but no recommendation is built on it, and the website itself is something to confirm with the client.
 */
function recommendFor(recommend, findings, catalogue, identity, category = null) {
  const web = findings.find(x => x.key === 'website');
  if (identity?.confidence !== 'UNCERTAIN' || web?.state !== 'VERIFIED_PRESENT') return recommend(findings, catalogue, category);
  const r = recommend(findings.filter(x => !PAGE_KEYS.has(x.key)), catalogue, category);
  return { ...r, toConfirm: ['website', ...r.toConfirm.filter(k => k !== 'website')] };
}

const NO_VERDICT = new Set(['UNABLE_TO_VERIFY', 'ACCESS_RESTRICTED', 'REQUIRES_CONFIRMATION']);

/** Folds new findings into old ones by key. A new verdict replaces an old one; a new "could not check / restricted / to confirm" never replaces an old verdict (it only replaces an older one of its own kind, so the latest reason shows). */
export function mergeFindings(old, fresh) {
  const byKey = new Map(old.map(f => [f.key, f]));
  for (const f of fresh) { const o = byKey.get(f.key); if (!o || !NO_VERDICT.has(f.state) || NO_VERDICT.has(o.state)) byKey.set(f.key, f); }
  return [...byKey.values()];
}

const withSource = (sources, add) => [...sources, ...add.filter(a => !sources.some(x => x.url === a.url))];

/** One competitor website read the same way as the client's. A failure is Unable to verify and never stops the job. */
async function checkCompetitor(c, { analyze, now }, cache = new Map()) {
  let a = cache.get(c.website);   // a site opened already (to judge what it sells) is not opened again for the comparison
  if (!a) {
    try { a = await analyze(c.website); } catch { a = { findings: [{ key: 'website', state: UNABLE, evidenceUrl: c.website, detail: 'The website could not be checked.', checkedAt: now() }], about: '' }; }
    cache.set(c.website, a);
  }
  const findings = a.findings;
  const web = findings.find(x => x.key === 'website');
  return { about: a.about ?? '', signals: comparisonSignals(findings), note: web && web.state !== 'VERIFIED_PRESENT' ? web.detail ?? null : null, source: web?.state === 'VERIFIED_PRESENT' ? { url: web.evidenceUrl, title: c.name, provider: 'chromium', checkedAt: web.checkedAt } : null };
}

/** Folds a Google Maps reading into what the website already gave: a verdict the website supports is never downgraded by a search that found nothing. */
function combineGoogle(web, r) {
  if (!web) return r;
  const took = NO_VERDICT.has(web.finding.state) || r.finding.state === 'VERIFIED_PRESENT';
  const hasData = r.reviews.rating !== null || r.reviews.count !== null;
  return { finding: took ? r.finding : web.finding, reviews: hasData || (took && NO_VERDICT.has(web.reviews.state)) ? r.reviews : web.reviews };
}

const noAnalysis = findings => ({ findings, links: [], rating: null });

/**
 * The Instagram and Google-listing findings, from what the client's OWN website links to and states. Instagram is opened only when the website links to a profile;
 * nothing is searched, so "no link" is "to confirm", never a gap. A crash while reading is Unable to verify and never stops the job.
 */
async function readSocial({ job, loaded, analysis, url, readInstagram, readGoogle, now, handleHint = null, wantInstagram = true, wantGoogle = true, fromWebsite = true, searchGoogle = true }) {
  const { instagramHandle, googleLink } = socialLinks(loaded ? analysis?.links ?? [] : []);   // links of a page that did not load are not trusted
  const handle = instagramHandle ?? handleHint;
  const out = { findings: [], reviews: null, handle, sources: [], placeId: null };
  if (wantInstagram) {
    let ig;
    if (!loaded && !handle) ig = { key: 'instagram', state: 'REQUIRES_CONFIRMATION', evidenceUrl: null, detail: 'The website could not be read, so an Instagram link was not looked for. Ask the client for the handle.', checkedAt: now() };
    else if (!handle) ig = { key: 'instagram', state: 'REQUIRES_CONFIRMATION', evidenceUrl: null, detail: 'No Instagram link was found on the website. Ask the client for the handle.', checkedAt: now() };
    else {
      try { ig = await readInstagram(handle); } catch { ig = { key: 'instagram', state: UNABLE, evidenceUrl: null, detail: 'The Instagram page could not be read.', checkedAt: now() }; }
      if (ig.state === 'VERIFIED_PRESENT') out.sources.push({ url: ig.evidenceUrl, title: `Instagram profile @${handle}`, provider: 'chromium', checkedAt: ig.checkedAt });
    }
    out.findings.push(ig);
  }
  if (wantGoogle) {
    const web = fromWebsite ? googleFromWebsite({ loaded, link: googleLink, rating: analysis?.rating ?? null, url, now }) : null;
    let g = web;
    if (googleLink && fromWebsite) out.sources.push({ url: googleLink, title: 'Google listing link on the client website', provider: 'chromium', checkedAt: web.finding.checkedAt });
    if (searchGoogle && readGoogle) {
      let r = null;
      try { r = await readGoogle({ business: job.business, city: job.city ?? null, category: job.category ?? null }); } catch { r = null; }   // a crash here never stops the job
      if (r) {
        g = combineGoogle(web, r);
        out.placeId = r.placeId ?? null;
        if (g.finding === r.finding && r.finding.state === 'VERIFIED_PRESENT') out.sources.push({ url: r.finding.evidenceUrl, title: 'Google Maps listing', provider: r.placeId ? 'google_places' : 'chromium', checkedAt: r.finding.checkedAt });
      }
    }
    if (g) { out.findings.push(g.finding); out.reviews = g.reviews; }
  }
  return out;
}

/** Nearby competitors from the discovery step, each website (up to MAX_COMPARE) read the same way as the client's. A failure here is shown as Unable to verify and never stops the job. */
async function researchCompetitors(job, { discover, analyze, now, about = '' }) {
  let found;
  try { found = await discover(job); } catch { found = { state: 'UNABLE_TO_VERIFY', detail: 'The competitor lookup could not be completed. Try again later.', items: [], source: null }; }
  const sources = [];
  if (found.source && (found.state === 'VERIFIED_PRESENT' || found.state === 'NO_VERIFIED_RESULT')) sources.push({ url: found.source.url, title: SOURCE_TITLE[found.source.provider] ?? 'OpenStreetMap (open map data)', provider: found.source.provider, checkedAt: found.source.checkedAt });
  // Which of the listings really sell what the client sells: the Customer Qualification gates (see cq.mjs). A trade without rules keeps the map's own list and says so.
  let list = found.items, screening = { applied: false, note: '' }, rejected = [], reference = [], state = found.state, detail = found.detail ?? null;
  const cache = new Map();
  let opened = 0;
  if (list.length) {
    const lead = { business: job.business, category: job.category, city: job.city };
    let s = screenCompetitors({ lead, about, items: list });
    if (s.applicable) {
      // Map tags often do not say what a shop sells. For those with a website (within the per-job budget) its own words are read and the listings judged again.
      const byUrl0 = new Map(list.map(i => [i.sourceUrl, i]));
      const confirmed = [...s.direct, ...s.adjacent].filter(x => byUrl0.get(x.sourceUrl)?.website).length;   // these get their comparison first
      const unknown = s.rejected.filter(x => x.code === 'niche_unknown').map(x => byUrl0.get(x.sourceUrl)).filter(i => i?.website).slice(0, Math.max(0, MAX_COMPARE - confirmed));
      if (unknown.length) {
        for (const i of unknown) { opened++; i.about = (await checkCompetitor(i, { analyze, now }, cache)).about; }
        s = screenCompetitors({ lead, about, items: list });
      }
    }
    if (s.applicable) {
      const byUrl = new Map(list.map(i => [i.sourceUrl, i]));
      const pick = relevance => x => ({ ...byUrl.get(x.sourceUrl), relevance, reason: x.relevance?.reason ?? null });
      list = [...s.direct.map(pick('direct')), ...s.adjacent.map(pick('adjacent'))];
      rejected = s.rejected.map(x => ({ name: fromGoogle(x.sourceUrl) ? '' : x.name, code: x.code, reason: x.reason, sourceUrl: x.sourceUrl || null }));
      reference = s.national.map(x => ({ name: fromGoogle(x.sourceUrl) ? '' : x.name, reason: x.relevance?.reason ?? null, sourceUrl: x.sourceUrl || null }));
      screening = { applied: true, ownNiche: s.ownNiche.primaryLabel || null, nicheStatus: s.ownNiche.status };
      if (!list.length) { state = 'NO_VERIFIED_RESULT'; detail = 'Nearby businesses were found on the map, but none could be shown to sell what the client sells, so no competitor is listed. This does not mean there are none.'; }
    } else screening = { applied: false, note: s.note };
  }
  const items = [];
  for (const c of list) {
    let signals = comparisonSignals([]), note = null;
    if (c.website && (cache.has(c.website) || opened < MAX_COMPARE)) {
      if (!cache.has(c.website)) opened++;
      const r = await checkCompetitor(c, { analyze, now }, cache);
      signals = r.signals; note = r.note;
      if (r.source) sources.push(r.source);
    }
    items.push({ name: fromGoogle(c.sourceUrl) ? '' : c.name, website: c.website ?? null, phone: c.phone ?? null, sourceUrl: c.sourceUrl ?? null, ...(c.relevance ? { relevance: c.relevance, reason: c.reason } : {}), signals, note, checkedAt: now() });
  }
  return { section: { state, detail, checkedAt: now(), items, screening, rejected, reference }, sources };
}

/**
 * A retry: redoes only what could not be verified last time (the client site if any of its page checks failed, a failed competitor lookup, each competitor site that
 * failed) and merges it into the saved report, keeping every verified result and every earlier source. Recommendations are worked out again from the merged findings.
 */
async function retryJob(job, { progress, finish, analyze, discover, readInstagram, readGoogle, catalogue, recommend, now }) {
  const prev = job.previous, done = [], refresh = job.refresh ?? [];   // `refresh`: sections to redo although they did not fail (a reused report that went stale)
  const stage = async name => progress(job.jobId, name, done);
  try {
    if (!(await stage(RETRY_STAGES[0]))) return 'CANCELLED';
    let findings = prev.findings ?? [], sources = prev.sources ?? [], competitors = prev.competitors, reviews = prev.reviews, social = prev.social;
    done.push(RETRY_STAGES[0]);

    if (!(await stage(RETRY_STAGES[1]))) return 'CANCELLED';
    const site = websiteUrl(job.scopeWebsite ?? prev.business?.website);
    let fresh = null;
    if (site.url && !site.bad && (refresh.includes('website') || findings.some(f => f.state === UNABLE && PAGE_KEYS.has(f.key)))) {
      try {
        fresh = await analyze(site.url);
        findings = mergeFindings(findings, fresh.findings);
        const web = fresh.findings.find(x => x.key === 'website');
        if (web?.state === 'VERIFIED_PRESENT') sources = withSource(sources, [{ url: web.evidenceUrl, title: 'Client website', provider: 'chromium', checkedAt: web.checkedAt }]);
        else fresh = null;
      } catch { fresh = null; /* still unable: the earlier result stays */ }
    }
    done.push(RETRY_STAGES[1]);

    if (!(await stage(RETRY_STAGES[2]))) return 'CANCELLED';
    const state = k => findings.find(f => f.key === k)?.state;
    const igRetry = state('instagram') === UNABLE && social?.instagramHandle;                       // a failed reading, with its handle saved
    const igNew = fresh && (!state('instagram') || state('instagram') === 'REQUIRES_CONFIRMATION');  // the site loaded now and Instagram had no verdict
    const gNew = fresh && (!state('google_listing') || state('google_listing') === 'REQUIRES_CONFIRMATION');
    const igAgain = refresh.includes('social') && (fresh || social?.instagramHandle);   // a reused Instagram reading that went stale
    const gAgain = !!fresh && refresh.includes('reviews');
    const gRetry = !!readGoogle && state('google_listing') === UNABLE;                              // a failed Google search is repeated; a CAPTCHA or consent wall is not
    if (igRetry || igNew || igAgain || gNew || gAgain || gRetry) {
      const web = (fresh ?? noAnalysis([])).findings?.find(x => x.key === 'website');
      const r = await readSocial({ job, loaded: !!fresh, analysis: fresh, url: web?.evidenceUrl ?? null, readInstagram, readGoogle, now, handleHint: social?.instagramHandle ?? null, wantInstagram: !!(igRetry || igNew || igAgain), wantGoogle: !!(gNew || gAgain || gRetry), fromWebsite: !!(gNew || gAgain), searchGoogle: gRetry || (!!gNew && !state('google_listing')) });
      findings = mergeFindings(findings, r.findings);
      if (r.reviews && NO_VERDICT.has(reviews?.state ?? 'REQUIRES_CONFIRMATION')) reviews = r.reviews;
      if (r.handle) social = { ...(social ?? {}), instagramHandle: r.handle };
      if (r.placeId) prev.business = { ...(prev.business ?? {}), googlePlaceId: r.placeId };
      sources = withSource(sources, r.sources);
    }
    done.push(RETRY_STAGES[2]);

    if (!(await stage(RETRY_STAGES[3]))) return 'CANCELLED';
    if (competitors?.state === UNABLE || refresh.includes('competitors')) {
      const again = await researchCompetitors({ ...job, mapTag: prev.business?.mapListing?.tag ?? null }, { discover, analyze, now, about: fresh?.about ?? '' });
      competitors = again.section;
      sources = withSource(sources, again.sources);
    } else if (competitors) {
      let opened = 0;
      const items = [];
      for (const c of competitors.items) {
        if (c.website && c.signals.website === UNABLE && opened < MAX_COMPARE) {
          opened++;
          const r = await checkCompetitor(c, { analyze, now });
          items.push({ ...c, signals: r.signals.website === UNABLE ? c.signals : r.signals, note: r.note, checkedAt: now() });   // still failing: the old signals stay, the latest reason shows
          if (r.source) sources = withSource(sources, [r.source]);
          continue;
        }
        items.push(c);
      }
      competitors = { ...competitors, items };
    }
    done.push(RETRY_STAGES[3]);

    if (!(await stage(RETRY_STAGES[4]))) return 'CANCELLED';
    // the identity is judged again only when the website was read again; otherwise the saved judgement stays
    const identity = fresh ? identityCheck({ business: job.business, city: job.city, website: fresh.findings.find(x => x.key === 'website'), about: fresh.about, instagramHandle: social?.instagramHandle ?? null }) : prev.identity;
    const { recommendations, toConfirm, suggestions } = recommendFor(recommend, findings, catalogue, identity, job.category ?? null);
    done.push(RETRY_STAGES[4]);

    if (!(await stage(RETRY_STAGES[5]))) return 'CANCELLED';
    const report = { ...prev, ...(identity ? { identity } : {}), ...(job.reusedFrom ? { reusedFrom: job.reusedFrom, business: { ...(prev.business ?? {}), category: job.category ?? null, city: job.city ?? null, website: job.scopeWebsite ?? null } } : {}), findings, recommendations, toConfirm, ...(suggestions?.length ? { suggestions } : { suggestions: undefined }), sources, ...(competitors ? { competitors } : {}), ...(reviews ? { reviews } : {}), ...(social ? { social } : {}) };
    done.push(RETRY_STAGES[5]);
    if (!(await stage(RETRY_STAGES[5]))) return 'CANCELLED';
    return finishWith(finish, job.jobId, report);
  } catch {
    try { await finish(job.jobId, 'FAILED', null, CRASH); } catch { /* the stale-job takeover will pick it up */ }
    return 'FAILED';
  }
}

/** runJob(job, deps) → 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'CANCELLED'. deps: progress(jobId, stage, done) → false when cancelled; finish(jobId, status, report, error) → false when no longer running. */
// What belongs to the client's website: dropped when the client's website is a different one, never carried over to the new site.
const SITE_KEYS = new Set([...PAGE_KEYS, 'instagram', 'google_listing']);
const dropSite = prev => ({ ...prev, findings: (prev.findings ?? []).filter(f => !SITE_KEYS.has(f.key)), reviews: undefined, social: undefined, sources: (prev.sources ?? []).filter(s => !/^(Client website|Instagram profile|Google)/.test(s.title ?? '')) });

/** A saved report of the same client, reused: whole when everything is still fresh, otherwise only the stale sections are redone through the retry path. */
async function reuseJob(job, saved, plan, deps) {
  const reusedFrom = { jobId: plan.reusedFrom, savedAt: plan.savedAt, refreshed: plan.refresh };
  if (plan.refresh.length) {
    let previous = plan.siteChanged ? dropSite(saved.report) : saved.report;
    if (plan.siteChanged) {
      const site = websiteUrl(job.scopeWebsite), at = deps.now();
      if (!site.url || site.bad) previous = { ...previous, findings: [...previous.findings, { key: 'website', state: site.bad ? 'UNABLE_TO_VERIFY' : 'REQUIRES_CONFIRMATION', evidenceUrl: null, detail: site.bad ? 'The website address on file could not be used.' : 'No website is on file for this client. Ask the client.', checkedAt: at }] };
    }
    return retryJob({ ...job, retry: true, previous, refresh: plan.refresh, reusedFrom }, deps);
  }
  try {
    if (!(await deps.progress(job.jobId, RETRY_STAGES[0], []))) return 'CANCELLED';
    return finishWith(deps.finish, job.jobId, { ...saved.report, reusedFrom });
  } catch {
    try { await deps.finish(job.jobId, 'FAILED', null, CRASH); } catch { /* the stale-job takeover will pick it up */ }
    return 'FAILED';
  }
}

export async function runJob(job, deps) {
  const now = deps.now ?? (() => new Date().toISOString());
  if (job.retry && job.previous) return retryJob(job, { now, ...deps });
  // shortcut: with no website on file the map lookup runs every time (it is one free request), so a saved report is not reused; reuse it once the
  // reuse plan knows a website found on the map from one typed on the profile.
  if (!job.retry && deps.savedFor && job.scopeWebsite) {
    let saved = null;
    try { saved = await deps.savedFor(job); } catch { saved = null; }   // no saved report to be had: research as usual
    const plan = planReuse({ job, saved, nowMs: Date.parse(now()) });
    if (plan.eligible) return reuseJob(job, saved, plan, { ...deps, now });
  }
  return fullRun(job, deps);
}

async function fullRun(job, { progress, finish, analyze, discover, findBusiness, findPlace, searchWebsite, searchInstagram, readInstagram, readGoogle, catalogue, recommend, now = () => new Date().toISOString() }) {
  const done = [];
  const stage = async name => { if (!(await progress(job.jobId, name, done))) return false; return true; };
  try {
    if (!(await stage(STAGES[0]))) return 'CANCELLED';
    let site = websiteUrl(job.scopeWebsite);
    // The client's Google listing (Places API, when its key is set): its website is used when none is on file.
    let gplace = null;
    if (findPlace) { try { gplace = await findPlace(job); } catch { gplace = null; } }
    let siteFrom = site.none ? null : 'file';
    if (site.none && gplace?.website && !websiteUrl(gplace.website).bad) { site = websiteUrl(gplace.website); siteFrom = 'google'; }
    // Still no website: look for the business's own listing on the free map; its website (if it lists one) is read like one on file.
    let listing = null;
    if ((site.none || !categoryFilters(job.category)) && findBusiness) { try { listing = await findBusiness(job); } catch { listing = null; } }
    if (site.none && listing?.website) { site = websiteUrl(listing.website); siteFrom = 'map'; }   // a website on file always wins
    // Still none: a web search (Tavily or Exa, when a key is set); a result counts only when its address carries the business name.
    let foundSite = null;
    if (site.none && searchWebsite) { try { foundSite = await searchWebsite(job); } catch { foundSite = null; } }
    if (site.none && foundSite?.url) { site = websiteUrl(foundSite.url); siteFrom = 'search'; }
    done.push(STAGES[0]);

    if (!(await stage(STAGES[1]))) return 'CANCELLED';
    let analysis;
    if (site.url && !site.bad) {
      try { analysis = await analyze(site.url); }   // a crash reading the site never stops the job
      catch { analysis = noAnalysis([{ key: 'website', state: 'UNABLE_TO_VERIFY', evidenceUrl: site.url, detail: 'The website could not be checked.', checkedAt: now() }]); }
    }
    else if (site.bad) analysis = noAnalysis([{ key: 'website', state: 'UNABLE_TO_VERIFY', evidenceUrl: null, detail: 'The website address on file could not be used.', checkedAt: now() }]);
    // No website on file or on the map: to confirm with the client, never a gap. Map listings in India often lack a website tag (chains included).
    else analysis = noAnalysis([{ key: 'website', state: 'REQUIRES_CONFIRMATION', evidenceUrl: listing?.sourceUrl ?? null,
      detail: listing ? `Listed on OpenStreetMap (${listing.address ?? listing.name}) without a website. Ask the client whether they have one.` : `No website is on file for this client, and none was found${findPlace ? ' on Google Maps,' : ''} on the free map${searchWebsite ? ' or by a web search' : ''}. Ask the client.`, checkedAt: now() }]);
    // the map's website did not load (often an old address): a web search may find the one in use
    if (siteFrom === 'map' && analysis.findings.find(x => x.key === 'website')?.state !== 'VERIFIED_PRESENT' && searchWebsite) {
      let alt = null;
      try { alt = await searchWebsite(job, { skip: site.url }); } catch { alt = null; }
      if (alt?.url && !websiteUrl(alt.url).bad) {
        let again = null;
        try { again = await analyze(websiteUrl(alt.url).url); } catch { again = null; }
        if (again?.findings?.find(x => x.key === 'website')?.state === 'VERIFIED_PRESENT') { site = websiteUrl(alt.url); siteFrom = 'search'; foundSite = alt; analysis = again; }
      }
    }
    const FOUND_ON = { google: "the business's Google Maps listing", map: "the business's OpenStreetMap listing", search: 'a web search for the business name (confirm it with the client)' };
    if (FOUND_ON[siteFrom]) analysis = { ...analysis, findings: analysis.findings.map(x => (x.key === 'website' ? { ...x, detail: `${x.detail ?? ''} (website found on ${FOUND_ON[siteFrom]})`.trim() } : x)) };
    let findings = analysis.findings;
    const web = findings.find(x => x.key === 'website');
    done.push(STAGES[1]);

    if (!(await stage(STAGES[2]))) return 'CANCELLED';
    const loaded = web?.state === 'VERIFIED_PRESENT';
    // Instagram: the one the website or map listing links to; else a web search, kept only when the profile's handle or title carries the name.
    const linked = socialLinks(loaded ? analysis.links ?? [] : []).instagramHandle ?? listing?.instagram ?? null;
    let igFound = null;
    if (!linked && searchInstagram) { try { igFound = await searchInstagram(job); } catch { igFound = null; } }
    const social = await readSocial({ job, loaded, analysis, url: web?.evidenceUrl ?? null, readInstagram, readGoogle: findPlace ? async () => gplace : readGoogle, now, handleHint: linked ?? igFound?.handle ?? null });
    const bySearch = !!igFound && social.handle === igFound.handle;
    const elsewhere = bySearch && igFound.cityMatch === false;   // same name, but nothing places the account in this city
    if (bySearch) {
      social.findings = social.findings.map(f => (f.key !== 'instagram' ? f : elsewhere
        ? { ...f, state: f.state === 'VERIFIED_PRESENT' ? 'REQUIRES_CONFIRMATION' : f.state, detail: `Possible profile only: ${f.detail ?? ''} A web search found @${igFound.handle} with the business name, but nothing in the result names ${job.city}, so it may be another business with the same name. Ask the client for their handle.`.replace(/\s+/g, ' ').trim() }
        : { ...f, detail: `${f.detail ?? ''} Found by a web search for the business name, not linked from its website: confirm with the client that it is theirs.`.trim() }));
      social.sources.push({ url: igFound.url, title: `Web search result (${igFound.provider})`, provider: igFound.provider, checkedAt: now() });
      if (elsewhere) social.handle = null;   // not the client's account until confirmed: no identity evidence, no pitch from it
    }
    findings = [...findings, ...social.findings];
    done.push(STAGES[2]);

    if (!(await stage(STAGES[3]))) return 'CANCELLED';
    // the trade the name states beats a broad category and the map's own tag (a bakery tagged as a cafe is still compared with bakeries)
    const trade = tradeFromName(job.business);
    const competitors = await researchCompetitors({ ...job, category: trade ?? job.category, mapTag: trade ? null : listing?.mapTag ?? null, near: gplace?.near ?? null }, { discover, analyze, now });
    done.push(STAGES[3]);

    if (!(await stage(STAGES[4]))) return 'CANCELLED';
    // a handle found by search is not evidence that the website is this business's (the identity check says "the account this website links to")
    const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
    const mapListing = listing ? { linksWebsite: !!listing.website && !!site.url && hostOf(listing.website) === hostOf(site.url) } : null;
    const identity = identityCheck({ business: job.business, city: job.city, website: web, about: analysis.about, instagramHandle: bySearch ? null : social.handle, mapListing, searchedHandle: bySearch ? social.handle : null });
    const { recommendations, toConfirm, suggestions } = recommendFor(recommend, findings, catalogue, identity, job.category ?? null);
    done.push(STAGES[4]);

    if (!(await stage(STAGES[5]))) return 'CANCELLED';
    const report = {
      business: { name: job.business, category: job.category ?? null, city: job.city ?? null, website: job.scopeWebsite ?? (siteFrom && siteFrom !== 'file' ? site.url : null), ...(listing ? { mapListing: { address: listing.address, url: listing.sourceUrl, tag: listing.mapTag ?? null } } : {}), ...(social.placeId ? { googlePlaceId: social.placeId } : {}) },
      findings, recommendations, toConfirm, ...(suggestions?.length ? { suggestions } : {}), competitors: competitors.section, reviews: social.reviews, social: { instagramHandle: social.handle },
      identity,
      sources: [
        ...(loaded ? [{ url: web.evidenceUrl, title: 'Client website', provider: 'chromium', checkedAt: web.checkedAt }] : []),
        ...(listing ? [{ url: listing.sourceUrl, title: 'OpenStreetMap listing of the business', provider: 'openstreetmap', checkedAt: now() }] : []),
        ...(siteFrom === 'search' ? [{ url: site.url, title: `Web search result (${foundSite.provider})`, provider: foundSite.provider, checkedAt: now() }] : []),
        ...social.sources,
        ...competitors.sources,
      ],
    };
    done.push(STAGES[5]);
    if (!(await stage(STAGES[5]))) return 'CANCELLED';   // lists the last stage as finished before the result is stored
    return finishWith(finish, job.jobId, report);
  } catch {
    try { await finish(job.jobId, 'FAILED', null, CRASH); } catch { /* the stale-job takeover will pick it up */ }
    return 'FAILED';
  }
}
