// Whether a saved report can stand in for new research, and which parts must be redone. Pure: the caller fetches the saved report and acts on the plan.
// A report is only ever reused for the SAME client record (its id), after its saved identity still matches the client now. A name or a phone number alone never selects a report.
// This is the CRM-side rule the Customer Qualification engine does not have (its reuse guard matches name and city text only).

/** Days a result stays usable, per section. Facts about a business change slowly; the page checks and Instagram change faster than who the competitors are. */
export const TTL_DAYS = { website: 14, social: 7, reviews: 14, competitors: 30 };
export const SECTIONS = ['website', 'social', 'reviews', 'competitors'];

const norm = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const hostOf = raw => {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`).hostname.replace(/^www\./, ''); } catch { return null; }
};
const ageDays = (iso, nowMs) => (nowMs - Date.parse(iso)) / 864e5;
const stale = (iso, days, nowMs) => !Number.isFinite(Date.parse(iso)) || ageDays(iso, nowMs) > days;

/** planReuse({ job, saved, nowMs, ttl }) -> { eligible, reason, reuse: [section], refresh: [section], reusedFrom, savedAt, siteChanged } */
export function planReuse({ job, saved, nowMs = Date.now(), ttl = TTL_DAYS }) {
  const no = reason => ({ eligible: false, reason, reuse: [], refresh: [...SECTIONS], reusedFrom: null, savedAt: null });
  if (!saved?.report) return no('There is no saved report for this client.');
  if (!job.contactId || saved.contactId !== job.contactId) return no('A report is reused only for the same client record, never because a name or a phone number looks alike.');
  const r = saved.report, b = r.business ?? {};
  if (norm(b.name) !== norm(job.business)) return no('The business name has changed since this report, so it is a different identity.');
  const ca = norm(b.city), cb = norm(job.city);
  if (ca && cb && !ca.includes(cb) && !cb.includes(ca)) return no('The city has changed since this report, so it is a different identity.');

  const findings = r.findings ?? [];
  const find = k => findings.find(x => x.key === k);
  const web = find('website');
  const jobSite = hostOf(job.scopeWebsite);
  const savedSite = Object.hasOwn(b, 'website') ? hostOf(b.website) : hostOf(web?.evidenceUrl);   // an old report has no snapshot: the site it actually checked
  const siteChanged = jobSite !== savedSite;

  const refresh = new Set();
  if (siteChanged || (jobSite && (!web || web.state === 'UNABLE_TO_VERIFY' || stale(web.checkedAt, ttl.website, nowMs)))) refresh.add('website');
  const igOld = find('instagram');
  if (refresh.has('website')) { refresh.add('social'); refresh.add('reviews'); }
  else if (jobSite) {
    if (!igOld || igOld.state === 'UNABLE_TO_VERIFY' || (igOld.state !== 'ACCESS_RESTRICTED' && stale(igOld.checkedAt, ttl.social, nowMs))) refresh.add('social');
    if (r.reviews && r.reviews.state !== 'ACCESS_RESTRICTED' && (r.reviews.state === 'UNABLE_TO_VERIFY' || stale(r.reviews.checkedAt, ttl.reviews, nowMs))) refresh.add('reviews');
  }
  if (refresh.has('reviews') && !refresh.has('website')) { refresh.add('website'); refresh.add('social'); }   // the reviews come from the client's own site: reading them again means reading the site again
  const comp = r.competitors;
  const reusedFrom = r.reusedFrom;   // a reuse row is written again and again: the lookup's own time, not the row's, decides
  const compAt = comp?.checkedAt ?? (comp?.items?.length ? comp.items.map(i => i.checkedAt).sort().at(-1) : reusedFrom?.savedAt ?? saved.createdAt);
  if (!comp || comp.state === 'UNABLE_TO_VERIFY' || stale(compAt, ttl.competitors, nowMs) || norm(b.category) !== norm(job.category)) refresh.add('competitors');

  return { eligible: true, reason: '', reuse: SECTIONS.filter(s => !refresh.has(s)), refresh: SECTIONS.filter(s => refresh.has(s)), reusedFrom: reusedFrom?.jobId ?? saved.jobId ?? null, savedAt: reusedFrom?.savedAt ?? saved.createdAt ?? null, siteChanged };
}
