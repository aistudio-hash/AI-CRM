// Reusing a saved report instead of researching again. Rules under test: a report is reused only for the SAME client record (never because a name or a phone number looks alike),
// the saved identity must still match what is on the client now, each section has its own freshness, a stale or failed section is the only part redone, and a failed check is never "reused" as a result.
import { planReuse, TTL_DAYS } from '../src/reuse.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const NOW = Date.parse('2026-12-10T10:00:00.000Z');
const ago = days => new Date(NOW - days * 864e5).toISOString();
const job = { contactId: 'c1', business: 'Smile Clinic', category: 'Dental clinic', city: 'Pune', scopeWebsite: 'https://smile.example/' };
const f = (key, state, days, extra = {}) => ({ key, state, evidenceUrl: 'https://smile.example/', detail: null, checkedAt: ago(days), ...extra });
const report = (days = {}) => ({
  business: { name: 'Smile Clinic', category: 'Dental clinic', city: 'Pune', website: 'https://smile.example/' },
  findings: [f('website', 'VERIFIED_PRESENT', days.site ?? 2), f('booking', 'NOT_DETECTED', days.site ?? 2), f('instagram', 'VERIFIED_PRESENT', days.social ?? 2, { evidenceUrl: 'https://www.instagram.com/smile/' })],
  reviews: { state: 'VERIFIED_PRESENT', origin: 'website', rating: 4.6, count: 120, evidenceUrl: 'https://smile.example/', detail: null, checkedAt: ago(days.social ?? 2) },
  social: { instagramHandle: 'smile' },
  competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [{ name: 'Dixit', website: null, phone: null, sourceUrl: null, signals: {}, note: null, checkedAt: ago(days.comp ?? 3) }] },
  recommendations: [], toConfirm: [], sources: [],
});
const saved = (over = {}, days) => ({ contactId: 'c1', jobId: 'old', createdAt: ago(2), report: report(days), ...over });

// ---- who a report may be reused for
let p = planReuse({ job, saved: null, nowMs: NOW });
check(!p.eligible && /no saved report/i.test(p.reason), 'with nothing saved there is nothing to reuse');
p = planReuse({ job, saved: saved({ contactId: 'c2' }), nowMs: NOW });
check(!p.eligible && /same client/i.test(p.reason), 'a report of another client record is never reused, even when the name and city are identical', p);
p = planReuse({ job: { ...job, business: 'Smile Clinic Pvt Ltd' }, saved: saved(), nowMs: NOW });
check(!p.eligible && /name/i.test(p.reason), 'a changed business name is a different identity: the report is not reused', p);
p = planReuse({ job: { ...job, city: 'Mumbai' }, saved: saved(), nowMs: NOW });
check(!p.eligible && /city/i.test(p.reason), 'a different city is a different identity', p);
p = planReuse({ job: { ...job, business: ' smile  CLINIC ', city: 'pune, maharashtra' }, saved: saved(), nowMs: NOW });
check(p.eligible, 'case, spacing and a longer city text do not break a match', p);

// ---- everything fresh
p = planReuse({ job, saved: saved(), nowMs: NOW });
check(p.eligible && p.refresh.length === 0 && ['website', 'social', 'reviews', 'competitors'].every(k => p.reuse.includes(k)) && p.reusedFrom === 'old', 'a fresh report of the same client is reused whole', p);

// ---- freshness is per section
p = planReuse({ job, saved: saved({}, { site: TTL_DAYS.website + 1 }), nowMs: NOW });
check(p.refresh.includes('website') && p.refresh.includes('reviews') && p.reuse.includes('competitors'), 'an old website check is redone together with what depends on the site; fresh competitors are kept', p);
p = planReuse({ job, saved: saved({}, { social: TTL_DAYS.social + 1 }), nowMs: NOW });
check(p.refresh.includes('social') && !p.refresh.includes('website'), 'an old Instagram reading is redone alone', p);
p = planReuse({ job, saved: saved({}, { comp: TTL_DAYS.competitors + 1 }), nowMs: NOW });
check(JSON.stringify(p.refresh) === JSON.stringify(['competitors']), 'old competitors are redone alone', p);

// ---- a failed check is redone, never reused as a result; a restriction is kept as it was
const withFinding = (key, state) => { const s = saved(); s.report.findings = s.report.findings.map(x => x.key === key ? { ...x, state } : x); return s; };
p = planReuse({ job, saved: withFinding('instagram', 'UNABLE_TO_VERIFY'), nowMs: NOW });
check(p.refresh.includes('social'), 'an Instagram reading that failed is repeated');
p = planReuse({ job, saved: withFinding('instagram', 'ACCESS_RESTRICTED'), nowMs: NOW });
check(!p.refresh.includes('social'), 'a reading Instagram restricted is not hammered again');
const failedComp = saved(); failedComp.report.competitors.state = 'UNABLE_TO_VERIFY';
check(planReuse({ job, saved: failedComp, nowMs: NOW }).refresh.includes('competitors'), 'a failed competitor lookup is repeated');

// ---- the inputs changed since the report
p = planReuse({ job: { ...job, scopeWebsite: 'https://new-smile.example/' }, saved: saved(), nowMs: NOW });
check(['website', 'social', 'reviews'].every(k => p.refresh.includes(k)) && p.reuse.includes('competitors'), 'a different website is read again, with its Instagram and reviews; competitors stay', p);
p = planReuse({ job: { ...job, scopeWebsite: null }, saved: saved(), nowMs: NOW });
check(p.refresh.includes('website'), 'a website that was removed from the client is not silently kept');
p = planReuse({ job: { ...job, category: 'Orthodontist' }, saved: saved(), nowMs: NOW });
check(p.refresh.includes('competitors') && p.reuse.includes('website'), 'a different category changes who the competitors are');
const noSite = saved(); noSite.report.business.website = null; noSite.report.findings = [f('website', 'REQUIRES_CONFIRMATION', 2)]; noSite.report.reviews = undefined; noSite.report.findings.push(f('instagram', 'REQUIRES_CONFIRMATION', 2));
p = planReuse({ job: { ...job, scopeWebsite: null }, saved: noSite, nowMs: NOW });
check(!p.refresh.includes('website') && !p.refresh.includes('social'), 'a client with no website, researched as such, is not redone for that');
p = planReuse({ job, saved: noSite, nowMs: NOW });
check(p.refresh.includes('website'), 'a website added since the report is read');

// ---- an old report without the website snapshot: the site it actually checked is compared
const legacy = saved(); delete legacy.report.business.website;
check(planReuse({ job, saved: legacy, nowMs: NOW }).refresh.length === 0, 'a report saved before the website snapshot is compared with the site it checked');
check(planReuse({ job: { ...job, scopeWebsite: 'https://other.example/' }, saved: legacy, nowMs: NOW }).refresh.includes('website'), 'and a different site is still caught');

// ---- an empty competitor list ages by when it was looked up, not by when the report row was written (a reuse row is written again and again)
const emptyAt = (checked, rowAge) => { const s = saved({ createdAt: ago(rowAge) }); s.report.competitors = { state: 'NO_VERIFIED_RESULT', detail: 'none', items: [], checkedAt: ago(checked) }; return s; };
check(planReuse({ job, saved: emptyAt(TTL_DAYS.competitors + 1, 1), nowMs: NOW }).refresh.includes('competitors'), 'an empty competitor result looked up 31 days ago is redone even though the report row is a day old', planReuse({ job, saved: emptyAt(31, 1), nowMs: NOW }));
check(!planReuse({ job, saved: emptyAt(5, 1), nowMs: NOW }).refresh.includes('competitors'), 'a recent empty competitor result is kept');
const legacyEmpty = saved({ createdAt: ago(40) }); legacyEmpty.report.competitors = { state: 'NO_VERIFIED_RESULT', detail: 'none', items: [] };
check(planReuse({ job, saved: legacyEmpty, nowMs: NOW }).refresh.includes('competitors'), 'an old empty result with no lookup time falls back to the date the report was saved');

// ---- a reused report points at the research it came from, not at the reuse row in between
const row = saved({ jobId: 'mid', createdAt: ago(1) }); row.report.reusedFrom = { jobId: 'orig', savedAt: ago(9), refreshed: [] };
p = planReuse({ job, saved: row, nowMs: NOW });
check(p.reusedFrom === 'orig' && p.savedAt === ago(9), 'the origin job and the time the research was really done are carried forward', p);

console.log(`${passed} reuse checks passed`);
