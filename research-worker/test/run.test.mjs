// The job runner: real stages in order, stops at once when the job is cancelled, never stores a "gap" for a check that could not be made,
// and ends every job with a stored result or a plain failure. All outside calls are stand-ins here; the browser part is tested in analyze.test.mjs.
import { mergeFindings, outcome, RETRY_STAGES, runJob, STAGES } from '../src/run.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const NOW = () => '2026-12-03T10:00:00.000Z';
const JOB = { jobId: 'j1', contactId: 'c1', business: 'Smile Clinic', category: 'Dental', city: 'Pune', address: null, phone: null, scopeWebsite: 'smile.example' };
const CATALOGUE = [{ code: 'APPOINTO', name: 'Appointo' }, { code: 'AI_WEBSITE', name: 'AI Website' }];
const f = (key, state, extra = {}) => ({ key, state, evidenceUrl: 'https://smile.example/', detail: null, checkedAt: NOW(), ...extra });
const GOOD = [f('website', 'VERIFIED_PRESENT', { detail: 'Loaded: Smile Clinic' }), f('booking', 'NOT_DETECTED'), f('chat', 'UNABLE_TO_VERIFY')];

const COMP = { state: 'VERIFIED_PRESENT', detail: '2 nearby dental businesses from open map data.', source: { url: 'https://overpass-api.de/api/interpreter', provider: 'openstreetmap', checkedAt: NOW() },
  items: [{ name: 'Dixit Dental', website: 'https://dixit.example/', phone: '1', sourceUrl: 'https://www.openstreetmap.org/node/2' }, { name: 'No Site Dental', website: null, phone: null, sourceUrl: 'https://www.openstreetmap.org/node/3' }] };
const harness = (over = {}) => {
  const log = { progress: [], finish: [], analyzed: [] };
  const deps = {
    progress: async (id, stage, done) => { log.progress.push({ stage, done: [...done] }); return over.progressOk ? over.progressOk(log.progress.length) : true; },
    finish: async (id, status, report, error) => { log.finish.push({ status, report, error }); return over.finishOk ?? true; },
    analyze: async url => { log.analyzed.push(url); if (over.unableFor === url) return { findings: [f('website', 'UNABLE_TO_VERIFY', { detail: 'The address was not found.', evidenceUrl: url })], links: [], rating: null }; if (over.analyzeThrows || over.analyzeThrowsFor === url) throw new Error('boom: internal detail'); const findings = over.findings ?? GOOD.map(x => x.key === 'website' ? { ...x, evidenceUrl: url.endsWith('/') ? url : url + '/' } : x); const own = url === 'https://smile.example'; return { findings, links: own ? (over.links ?? []) : [], rating: own ? (over.rating ?? null) : null }; },
    readInstagram: async handle => { log.instagram = [...(log.instagram ?? []), handle]; if (over.instagramThrows) throw new Error('boom'); return over.instagram ?? { key: 'instagram', state: 'VERIFIED_PRESENT', evidenceUrl: `https://www.instagram.com/${handle}/`, detail: `Public profile @${handle}: 10 followers, 2 posts`, checkedAt: NOW() }; },
    readGoogle: async q => { log.google = [...(log.google ?? []), q]; if (over.googleThrows) throw new Error('boom'); return over.google ?? null; },
    discover: async () => { log.discovered = (log.discovered ?? 0) + 1; if (over.discoverThrows) throw new Error('boom'); return over.competitors ?? COMP; },
    catalogue: CATALOGUE,
    recommend: (findings, cat) => ({ recommendations: findings.some(x => x.key === 'booking' && x.state === 'NOT_DETECTED') ? [{ serviceCode: 'APPOINTO' }] : [], toConfirm: findings.filter(x => ['UNABLE_TO_VERIFY', 'ACCESS_RESTRICTED', 'REQUIRES_CONFIRMATION'].includes(x.state)).map(x => x.key) }),
    now: NOW,
  };
  return { deps, log };
};

const ENDED = s => s === 'COMPLETED' || s === 'PARTIAL';   // the job ended with a stored result

// ---- a normal run
let { deps, log } = harness();
let out = await runJob(JOB, deps);
check(ENDED(out), 'a run ends with a stored result', out);
check(JSON.stringify(log.progress.map(p => p.stage)) === JSON.stringify([...STAGES, STAGES.at(-1)]), 'the real stages are reported in order, the last one once more when it is finished', log.progress.map(p => p.stage));
check(log.progress[1].done[0] === STAGES[0] && log.progress.at(-1).done.length === STAGES.length, 'each report lists the stages already finished, all of them before the result is stored', log.progress);
check(log.analyzed[0] === 'https://smile.example' && log.analyzed.length === 2 && log.analyzed[1] === 'https://dixit.example/', 'the client website gets https:// and is analysed; only competitors with a website are analysed too', log.analyzed);
const fin = log.finish[0];
check(fin.status === outcome(fin.report).status && (fin.status === 'COMPLETED' ? fin.error === null : /did not answer/.test(fin.error)), 'the status follows what really failed, and a partial result says what', fin);
check(fin.report.business.name === 'Smile Clinic' && fin.report.findings.length === 5 && fin.report.recommendations.length === 1 && fin.report.toConfirm[0] === 'chat', 'the report holds findings, recommendations and what to confirm', fin.report);
check(fin.report.sources[0].url === 'https://smile.example/' && fin.report.sources[0].provider === 'chromium', 'the website is listed as a source with its address', fin.report.sources);
check(['CONFIRMED', 'LIKELY', 'UNCERTAIN'].includes(fin.report.identity?.confidence) && fin.report.identity.evidence.length > 0, 'the report says how sure it is that the website is this business, with the evidence', fin.report.identity);
const comp = fin.report.competitors;
check(comp.state === 'VERIFIED_PRESENT' && comp.items.length === 2 && comp.items[0].signals.booking === 'NOT_DETECTED' && comp.items[0].signals.website === 'VERIFIED_PRESENT', 'a competitor with a website gets the same page signals as the client', comp);
check(Object.values(comp.items[1].signals).every(x => x === 'REQUIRES_CONFIRMATION') && comp.items[1].website === null, 'a competitor with no website listed is "to confirm" in every column, never a gap', comp.items[1]);
check(fin.report.sources.some(s => s.provider === 'openstreetmap') && fin.report.sources.some(s => s.url === 'https://dixit.example/' && s.provider === 'chromium'), 'the map data and each analysed competitor site are listed as sources', fin.report.sources);

// ---- social media and reviews, read from what the client's own website links to
({ deps, log } = harness({ links: ['https://www.instagram.com/smile.clinic/', 'https://g.page/smile-clinic'], rating: { value: 4.6, count: 88 } }));
out = await runJob(JOB, deps);
let rr = log.finish[0].report;
const fi = k => rr.findings.find(x => x.key === k);
check(JSON.stringify(log.instagram) === JSON.stringify(['smile.clinic']) && fi('instagram').state === 'VERIFIED_PRESENT' && fi('google_listing').state === 'VERIFIED_PRESENT' && fi('google_listing').evidenceUrl === 'https://g.page/smile-clinic', 'the Instagram profile and the Google listing link found on the website are read and recorded', rr.findings.map(x => `${x.key}:${x.state}`));
check(rr.reviews.origin === 'website' && rr.reviews.rating === 4.6 && rr.reviews.count === 88 && rr.social.instagramHandle === 'smile.clinic', 'the rating the website states is kept as such, and the handle is kept for a retry', { reviews: rr.reviews, social: rr.social });
check(rr.sources.some(x => x.url === 'https://www.instagram.com/smile.clinic/') && rr.sources.some(x => x.url === 'https://g.page/smile-clinic'), 'the Instagram profile and the listing link are listed as sources');
check(JSON.stringify(log.progress.map(p => p.stage).slice(0, 6)) === JSON.stringify(STAGES) && STAGES[2] === 'Reading social media and reviews', 'a full run has the social stage in its real stages');

({ deps, log } = harness());
await runJob(JOB, deps);
rr = log.finish[0].report;
check(!log.instagram && rr.findings.find(x => x.key === 'instagram').state === 'REQUIRES_CONFIRMATION' && /No Instagram link/.test(rr.findings.find(x => x.key === 'instagram').detail) && rr.findings.find(x => x.key === 'google_listing').state === 'REQUIRES_CONFIRMATION' && rr.reviews.state === 'REQUIRES_CONFIRMATION', 'with no links on the website both are "to confirm" (nothing was searched), and Instagram is not opened');

({ deps, log } = harness({ findings: [f('website', 'UNABLE_TO_VERIFY')], links: ['https://www.instagram.com/smile.clinic/'] }));
await runJob(JOB, deps);
rr = log.finish[0].report;
check(!log.instagram && rr.findings.find(x => x.key === 'instagram').state === 'REQUIRES_CONFIRMATION' && /could not be read/i.test(rr.findings.find(x => x.key === 'instagram').detail), 'when the website could not be read, social links were not looked for and it says so');

({ deps, log } = harness({ links: ['https://www.instagram.com/smile.clinic/'], instagramThrows: true }));
out = await runJob(JOB, deps);
check(ENDED(out) && log.finish[0].report.findings.find(x => x.key === 'instagram').state === 'UNABLE_TO_VERIFY', 'an Instagram reading that crashes is Unable to verify and never stops the job');

({ deps, log } = harness({ links: ['https://www.instagram.com/smile.clinic/'], instagram: { key: 'instagram', state: 'ACCESS_RESTRICTED', evidenceUrl: 'https://www.instagram.com/smile.clinic/', detail: 'Instagram asks for a login before it shows this profile.', checkedAt: NOW() } }));
await runJob(JOB, deps);
check(log.finish[0].report.findings.find(x => x.key === 'instagram').state === 'ACCESS_RESTRICTED' && !log.finish[0].report.sources.some(x => /instagram/.test(x.url)), 'a login wall is stored as Access restricted and is not listed as a source');


// ---- Google Maps listing (read by the worker for the business name and city)
({ deps, log } = harness({ google: { finding: { key: 'google_listing', state: 'VERIFIED_PRESENT', evidenceUrl: 'https://www.google.com/maps/place/Smile', detail: 'x', checkedAt: NOW() }, reviews: { state: 'VERIFIED_PRESENT', origin: 'google', rating: 4.6, count: null, evidenceUrl: null, detail: 'x', checkedAt: NOW() } } }));
out = await runJob(JOB, deps);
rr = log.finish[0].report;
check(ENDED(out) && JSON.stringify(log.google) === JSON.stringify([{ business: 'Smile Clinic', city: 'Pune', category: 'Dental' }]), 'Google is searched once, with the business name, city and category', log.google);
check(rr.findings.find(x => x.key === 'google_listing').state === 'VERIFIED_PRESENT' && /google\.com\/maps/.test(rr.findings.find(x => x.key === 'google_listing').evidenceUrl) && rr.reviews.origin === 'google' && rr.reviews.rating === 4.6 && rr.sources.some(x => /google\.com\/maps/.test(x.url)), 'a listing read on Google replaces the website-derived result, its rating is stored as from Google and its address is a source', rr.reviews);
({ deps, log } = harness({ google: { finding: { key: 'google_listing', state: 'ACCESS_RESTRICTED', evidenceUrl: 'https://www.google.com/maps/place/Smile', detail: 'Google showed a CAPTCHA.', checkedAt: NOW() }, reviews: { state: 'ACCESS_RESTRICTED', origin: 'google', rating: null, count: null, evidenceUrl: null, detail: 'Google showed a CAPTCHA.', checkedAt: NOW() } } }));
await runJob(JOB, deps);
rr = log.finish[0].report;
check(rr.findings.find(x => x.key === 'google_listing').state === 'ACCESS_RESTRICTED' && rr.reviews.state === 'ACCESS_RESTRICTED' && !rr.sources.some(x => /google\.com\/maps/.test(x.url)), 'a consent or CAPTCHA wall is shown as Access restricted (no link on the site to confirm instead) and is not a source', rr);
({ deps, log } = harness({ links: ['https://g.page/smile'], google: { finding: { key: 'google_listing', state: 'NO_VERIFIED_RESULT', evidenceUrl: 'https://www.google.com/maps/place/Smile', detail: 'none', checkedAt: NOW() }, reviews: { state: 'NO_VERIFIED_RESULT', origin: 'google', rating: null, count: null, evidenceUrl: null, detail: 'none', checkedAt: NOW() } } }));
await runJob(JOB, deps);
rr = log.finish[0].report;
check(rr.findings.find(x => x.key === 'google_listing').state === 'VERIFIED_PRESENT' && /g\.page/.test(rr.findings.find(x => x.key === 'google_listing').evidenceUrl), 'a verdict the website supports is never downgraded by a Google search that found nothing', rr.findings.find(x => x.key === 'google_listing'));
({ deps, log } = harness({ google: { finding: { key: 'google_listing', state: 'NO_VERIFIED_RESULT', evidenceUrl: 'https://www.google.com/maps/place/Smile', detail: 'none', checkedAt: NOW() }, reviews: { state: 'NO_VERIFIED_RESULT', origin: 'google', rating: null, count: null, evidenceUrl: null, detail: 'none', checkedAt: NOW() } } }));
await runJob(JOB, deps);
check(log.finish[0].report.findings.find(x => x.key === 'google_listing').state === 'NO_VERIFIED_RESULT', 'with nothing on the website, a search that found no listing is No verified result found');
({ deps, log } = harness({ googleThrows: true }));
out = await runJob(JOB, deps);
check(ENDED(out) && log.finish[0].report.findings.find(x => x.key === 'google_listing').state === 'REQUIRES_CONFIRMATION', 'a Google reading that crashes never stops the job; the website-derived result stands');

// ---- competitor problems never fail the job
({ deps, log } = harness({ analyzeThrowsFor: 'https://dixit.example/' }));
out = await runJob(JOB, deps);
check(ENDED(out) && log.finish[0].report.competitors.items[0].signals.website === 'UNABLE_TO_VERIFY', 'one competitor site that cannot be checked is Unable to verify; the rest of the research stands', log.finish[0].report.competitors);
({ deps, log } = harness({ discoverThrows: true }));
out = await runJob(JOB, deps);
check(out === 'PARTIAL' && /competitors/.test(log.finish[0].error) && log.finish[0].report.competitors.state === 'UNABLE_TO_VERIFY' && log.finish[0].report.competitors.items.length === 0, 'a failed competitor lookup is Unable to verify and does not stop the report');
({ deps, log } = harness({ competitors: { state: 'REQUIRES_CONFIRMATION', detail: 'Add the city.', items: [], source: COMP.source } }));
await runJob(JOB, deps);
check(log.finish[0].report.competitors.state === 'REQUIRES_CONFIRMATION' && !log.finish[0].report.sources.some(s => s.provider === 'openstreetmap'), 'a lookup that could not be made is not listed as a source');

// ---- the reason a competitor site could not be checked is kept with it
({ deps, log } = harness({ unableFor: 'https://dixit.example/' }));
await runJob(JOB, deps);
const [n1, n2] = log.finish[0].report.competitors.items;
check(n1.note === 'The address was not found.' && n2.note === null, 'a competitor site that could not be checked keeps the reason; the others have no note', [n1.note, n2.note]);
({ deps, log } = harness());
await runJob(JOB, deps);
check(log.finish[0].report.competitors.items.every(i => i.note === null), 'a competitor that was read fine has no note');

// ---- no website on file: nothing is searched, nothing becomes a gap
({ deps, log } = harness());
out = await runJob({ ...JOB, scopeWebsite: null }, deps);
const w = log.finish[0].report.findings.find(x => x.key === 'website');
check(!log.analyzed.some(u => /smile/.test(u)) && w.state === 'REQUIRES_CONFIRMATION' && log.finish[0].report.toConfirm.includes('website'), 'no website on file: not analysed, marked "to confirm" (never a gap)', w);
({ deps, log } = harness());
await runJob({ ...JOB, scopeWebsite: 'not a url with spaces' }, deps);
check(!log.analyzed.some(u => /not a url/.test(u)) && log.finish[0].report.findings.find(x => x.key === 'website').state === 'UNABLE_TO_VERIFY', 'an unusable address on file is Unable to verify and never visited');

// ---- cancelled by the person
({ deps, log } = harness({ progressOk: n => n < 2 }));
out = await runJob(JOB, deps);
check(out === 'CANCELLED' && log.finish.length === 0 && log.analyzed.length === 0, 'a cancelled job stops at once: no analysis, nothing stored', { out, log });
({ deps, log } = harness({ finishOk: false }));
out = await runJob(JOB, deps);
check(out === 'CANCELLED', 'a job cancelled while it ran ends quietly when the result is refused');

// ---- a crash ends in a plain failure, not a stack trace
({ deps, log } = harness());
out = await runJob(JOB, { ...deps, recommend: () => { throw new Error('boom: internal detail'); } });
check(out === 'FAILED' && log.finish[0].status === 'FAILED' && log.finish[0].report === null && !/boom|internal/.test(log.finish[0].error), 'a crash is stored as Failed in plain words, without internal detail', log.finish[0]);

// ---- no website on file: the business's own map listing is looked up; its website and Instagram are read, the listing is a source
({ deps, log } = harness());
let lookedUp = 0;
const listed = { name: 'Smile Clinic', address: 'Smile Clinic, FC Road, Pune', website: 'https://found.example/', instagram: 'smile.found', sourceUrl: 'https://www.openstreetmap.org/node/9' };
out = await runJob({ ...JOB, scopeWebsite: null }, { ...deps, findBusiness: async () => { lookedUp++; return listed; } });
let mapRep = log.finish[0].report;
check(ENDED(out) && log.analyzed[0] === 'https://found.example/' && /OpenStreetMap listing/.test(mapRep.findings.find(x => x.key === 'website').detail) && mapRep.business.website === 'https://found.example/' && mapRep.business.mapListing?.url === listed.sourceUrl && mapRep.sources.some(s => s.url === listed.sourceUrl) && log.instagram?.[0] === 'smile.found', 'a website found on the map is read and recorded with its listing as a source; the listed Instagram is read', mapRep.business);
({ deps, log } = harness());
out = await runJob({ ...JOB, scopeWebsite: null }, { ...deps, findBusiness: async () => ({ ...listed, website: null, instagram: null }) });
mapRep = log.finish[0].report;
check(log.analyzed.length === 1 && log.analyzed[0] !== 'https://found.example/' && /Listed on OpenStreetMap \(Smile Clinic, FC Road, Pune\) without a website/.test(mapRep.findings.find(x => x.key === 'website').detail) && mapRep.findings.find(x => x.key === 'website').state === 'REQUIRES_CONFIRMATION', 'a listing without a website says so and leaves the website to confirm with the client (a missing map tag is not proof)', mapRep.findings.find(x => x.key === 'website'));
({ deps, log } = harness());
out = await runJob({ ...JOB, scopeWebsite: null }, { ...deps, findBusiness: async () => { throw new Error('boom'); } });
check(ENDED(out) && /none was found on the free map/.test(log.finish[0].report.findings.find(x => x.key === 'website').detail), 'a failed map lookup never stops the job: no website, ask the client', log.finish[0].report.findings[0]);
({ deps, log } = harness());
out = await runJob(JOB, { ...deps, findBusiness: async () => { lookedUp++; return listed; } });
check(lookedUp === 1 && log.analyzed[0] === 'https://smile.example', 'a website on file is used as it is: no map lookup', { lookedUp, analyzed: log.analyzed });

// ---- a general category ("Retail") with a website on file: the typed website is read, never the listing's; the listing's map type still finds competitors
({ deps, log } = harness());
let seenTag;
out = await runJob({ ...JOB, category: 'Retail' }, { ...deps, findBusiness: async () => ({ ...listed, website: 'https://other.example/', mapTag: 'shop=bakery' }), discover: async j => { seenTag = j.mapTag; return deps.discover(j); } });
check(log.analyzed[0] === 'https://smile.example' && !log.analyzed.includes('https://other.example/') && seenTag === 'shop=bakery' && log.finish[0].report.business.website === 'smile.example' && !/OpenStreetMap listing/.test(log.finish[0].report.findings.find(x => x.key === 'website').detail), 'a typed website always wins over the map listing; the map type still reaches the competitor lookup', { analyzed: log.analyzed, seenTag, business: log.finish[0].report.business });

// ---- the rules are told the client's category (booking only fits a business customers book a time with)
({ deps, log } = harness());
let seenCategory;
out = await runJob({ ...JOB, category: 'Bakery' }, { ...deps, recommend: (findings, cat, category) => { seenCategory = category; return deps.recommend(findings, cat); } });
check(ENDED(out) && seenCategory === 'Bakery', 'the client category reaches the recommendation rules', seenCategory);

// ---- a crash reading the client's website (e.g. a script redirect mid-read) marks the website unable to verify; the job still ends with a result
({ deps, log } = harness({ analyzeThrows: true }));
out = await runJob(JOB, deps);
const crashedSite = log.finish[0].report?.findings.find(x => x.key === 'website');
check(ENDED(out) && crashedSite?.state === 'UNABLE_TO_VERIFY' && !/boom|internal/.test(crashedSite.detail), 'a website crash is Unable to verify in plain words, not a failed job', log.finish[0]);

// =============================== retry of failed checks ===============================
const sig = (website, booking = 'REQUIRES_CONFIRMATION', whatsapp = 'REQUIRES_CONFIRMATION', chat = 'REQUIRES_CONFIRMATION', mobile = 'REQUIRES_CONFIRMATION') => ({ website, booking, whatsapp, chat, mobile });
const ci = (name, website, signals) => ({ name, website, phone: null, sourceUrl: `https://www.openstreetmap.org/node/${name}`, signals, checkedAt: '2026-12-02T09:00:00.000Z' });
const PREV = () => ({
  business: { name: 'Smile Clinic', category: 'Dental', city: 'Pune' },
  findings: [f('website', 'UNABLE_TO_VERIFY', { detail: 'The page took too long to load.', checkedAt: '2026-12-02T09:00:00.000Z' }), f('instagram', 'ACCESS_RESTRICTED')],
  recommendations: [], toConfirm: ['website', 'instagram'],
  competitors: { state: 'VERIFIED_PRESENT', detail: '3 businesses', items: [
    ci('A', 'https://a.example', sig('UNABLE_TO_VERIFY')),
    ci('B', 'https://b.example', sig('VERIFIED_PRESENT', 'VERIFIED_PRESENT', 'NOT_DETECTED', 'NOT_DETECTED', 'VERIFIED_PRESENT')),
    ci('C', null, sig('REQUIRES_CONFIRMATION')),
  ] },
  sources: [{ url: 'https://b.example/', title: 'B', provider: 'chromium', checkedAt: '2026-12-02T09:00:00.000Z' }],
});
const RJOB = (previous = PREV()) => ({ ...JOB, retry: true, previous });

// ---- merging: a verdict is never replaced by a failure
const old = [f('website', 'VERIFIED_PRESENT'), f('booking', 'NOT_DETECTED'), f('chat', 'UNABLE_TO_VERIFY', { detail: 'old' })];
let m = mergeFindings(old, [f('website', 'UNABLE_TO_VERIFY'), f('booking', 'VERIFIED_PRESENT'), f('chat', 'NOT_DETECTED'), f('mobile', 'VERIFIED_PRESENT')]);
const mk = k => m.find(x => x.key === k).state;
check(mk('website') === 'VERIFIED_PRESENT' && mk('booking') === 'VERIFIED_PRESENT' && mk('chat') === 'NOT_DETECTED' && mk('mobile') === 'VERIFIED_PRESENT' && m.length === 4, 'new verdicts replace old ones; a new failure never replaces an old verdict; new findings are added', m.map(x => `${x.key}:${x.state}`));
check(mergeFindings([f('instagram', 'VERIFIED_PRESENT')], [f('instagram', 'REQUIRES_CONFIRMATION')])[0].state === 'VERIFIED_PRESENT' && mergeFindings([f('instagram', 'NOT_DETECTED')], [f('instagram', 'ACCESS_RESTRICTED')])[0].state === 'NOT_DETECTED', 'a new "restricted" or "to confirm" never replaces an old verdict either');
check(mergeFindings([f('chat', 'UNABLE_TO_VERIFY', { detail: 'old' })], [f('chat', 'UNABLE_TO_VERIFY', { detail: 'new' })])[0].detail === 'new', 'a failure replaces an older failure, so the latest reason is shown');

// ---- a retry redoes only what failed
({ deps, log } = harness());
out = await runJob(RJOB(), deps);
const rep = log.finish[0].report;
check(ENDED(out) && JSON.stringify(log.analyzed) === JSON.stringify(['https://smile.example', 'https://a.example']) && !log.discovered, 'only the client site and the competitor that failed are opened again; competitors that were fine and the lookup are not repeated', { analyzed: log.analyzed, discovered: log.discovered });
check(JSON.stringify(log.progress.map(p => p.stage)) === JSON.stringify([...RETRY_STAGES, RETRY_STAGES.at(-1)]), 'a retry reports its own real stages', log.progress.map(p => p.stage));
check(rep.findings.find(x => x.key === 'website').state === 'VERIFIED_PRESENT' && rep.findings.find(x => x.key === 'booking')?.state === 'NOT_DETECTED' && rep.findings.find(x => x.key === 'instagram').state === 'ACCESS_RESTRICTED', 'the retried site now has its findings; others stay', rep.findings.map(x => `${x.key}:${x.state}`));
const [ra, rb, rc] = rep.competitors.items;
check(ra.signals.website === 'VERIFIED_PRESENT' && ra.signals.booking === 'NOT_DETECTED', 'the retried competitor gets its new signals', ra);
check(JSON.stringify(rb) === JSON.stringify(PREV().competitors.items[1]) && JSON.stringify(rc) === JSON.stringify(PREV().competitors.items[2]), 'the other competitors are unchanged, down to the time they were checked');
check(rep.recommendations.length === 1 && rep.business.name === 'Smile Clinic', 'recommendations are worked out again from the merged findings, and the business is kept');
check(rep.sources.some(x => x.url === 'https://b.example/') && rep.sources.some(x => x.url === 'https://smile.example/') && rep.sources.some(x => x.url === 'https://a.example/') && new Set(rep.sources.map(x => x.url)).size === rep.sources.length, 'earlier sources are kept, new ones added, none twice', rep.sources.map(x => x.url));
check(log.finish[0].status === outcome(log.finish[0].report).status, 'a retry ends with the status of what really failed');

// ---- a retry of an Instagram reading that failed (the handle was kept in the report)
({ deps, log } = harness());
const igPrev = { ...PREV(), findings: [f('website', 'VERIFIED_PRESENT'), f('instagram', 'UNABLE_TO_VERIFY', { detail: 'The page took too long to load.' })], social: { instagramHandle: 'smile.clinic' }, competitors: undefined };
out = await runJob(RJOB(igPrev), deps);
check(JSON.stringify(log.instagram) === JSON.stringify(['smile.clinic']) && log.analyzed.length === 0 && log.finish[0].report.findings.find(x => x.key === 'instagram').state === 'VERIFIED_PRESENT', 'a retry reads the saved Instagram handle again without opening the website', { instagram: log.instagram, analyzed: log.analyzed });
({ deps, log } = harness());
const igWall = { ...igPrev, findings: [f('website', 'VERIFIED_PRESENT'), f('instagram', 'ACCESS_RESTRICTED')] };
await runJob(RJOB(igWall), deps);
check(!log.instagram, 'a login wall is not retried: it is not a failure a retry fixes');

// ---- a retry of a Google reading that failed
({ deps, log } = harness({ google: { finding: { key: 'google_listing', state: 'VERIFIED_PRESENT', evidenceUrl: 'https://www.google.com/maps/place/Smile', detail: 'x', checkedAt: NOW() }, reviews: { state: 'VERIFIED_PRESENT', origin: 'google', rating: 4.6, count: null, evidenceUrl: null, detail: 'x', checkedAt: NOW() } } }));
const gPrev = { ...PREV(), findings: [f('website', 'VERIFIED_PRESENT'), f('google_listing', 'UNABLE_TO_VERIFY', { detail: 'Google Maps did not show any results.' })], competitors: undefined };
out = await runJob(RJOB(gPrev), deps);
check(log.google?.length === 1 && log.analyzed.length === 0 && log.finish[0].report.findings.find(x => x.key === 'google_listing').state === 'VERIFIED_PRESENT' && log.finish[0].report.reviews.rating === 4.6, 'a retry searches Google again for a reading that failed, without reopening the website', log.google);
({ deps, log } = harness({ google: { finding: { key: 'google_listing', state: 'VERIFIED_PRESENT', evidenceUrl: 'https://www.google.com/maps/place/Smile', detail: 'x', checkedAt: NOW() }, reviews: { state: 'VERIFIED_PRESENT', origin: 'google', rating: 4.6, count: null, evidenceUrl: null, detail: 'x', checkedAt: NOW() } } }));
await runJob(RJOB({ ...gPrev, findings: [f('website', 'VERIFIED_PRESENT'), f('google_listing', 'ACCESS_RESTRICTED')] }), deps);
check(!log.google, 'a CAPTCHA or consent wall is not retried');

// ---- a retry that fails again keeps the earlier results
({ deps, log } = harness({ analyzeThrows: true }));
out = await runJob(RJOB(), deps);
check(ENDED(out) && log.finish[0].report.findings.find(x => x.key === 'website').state === 'UNABLE_TO_VERIFY' && log.finish[0].report.competitors.items[1].signals.booking === 'VERIFIED_PRESENT', 'when the retry fails again nothing already verified is lost, and the job still ends with a stored result', log.finish[0]);

// ---- a competitor that fails again shows the latest reason
({ deps, log } = harness({ unableFor: 'https://a.example' }));
out = await runJob(RJOB(), deps);
const stillA = log.finish[0].report.competitors.items[0];
check(stillA.signals.website === 'UNABLE_TO_VERIFY' && stillA.note === 'The address was not found.' && JSON.stringify(log.finish[0].report.competitors.items[1]) === JSON.stringify(PREV().competitors.items[1]), 'a competitor that still fails shows the new reason; the others are untouched', stillA);

// ---- a failed competitor lookup is repeated as a whole
({ deps, log } = harness());
out = await runJob(RJOB({ ...PREV(), findings: [f('website', 'VERIFIED_PRESENT')], competitors: { state: 'UNABLE_TO_VERIFY', detail: 'The free map service is busy.', items: [] } }), deps);
check(log.discovered === 1 && JSON.stringify(log.analyzed) === JSON.stringify(['https://dixit.example/']) && log.finish[0].report.competitors.state === 'VERIFIED_PRESENT', 'a failed lookup is made again, and the competitors it finds are opened; a client site that was fine is left alone', { analyzed: log.analyzed, discovered: log.discovered });

// ---- nothing failed, no saved competitors
({ deps, log } = harness());
const fine = { ...PREV(), findings: [f('website', 'VERIFIED_PRESENT'), f('booking', 'NOT_DETECTED')], competitors: undefined };
out = await runJob(RJOB(fine), deps);
check(ENDED(out) && log.analyzed.length === 0 && !log.discovered && JSON.stringify(log.finish[0].report.findings) === JSON.stringify(fine.findings) && log.finish[0].report.competitors === undefined, 'with nothing to retry nothing is opened and the report is kept as it was (a retry does not invent a competitor section)');

// ---- cancelled, crashed, or no saved report
({ deps, log } = harness({ progressOk: n => n < 2 }));
out = await runJob(RJOB(), deps);
check(out === 'CANCELLED' && log.finish.length === 0 && log.analyzed.length === 0, 'a cancelled retry stops at once and stores nothing');
({ deps, log } = harness({ finishOk: false }));
check(await runJob(RJOB(), deps) === 'CANCELLED', 'a retry cancelled while it ran ends quietly');
({ deps, log } = harness());
out = await runJob({ ...JOB, retry: true, previous: null }, deps);
check(ENDED(out) && JSON.stringify(log.progress.map(p => p.stage).slice(0, STAGES.length)) === JSON.stringify(STAGES), 'a retry with no saved report to build on runs as a normal full run');

// ---- competitors are screened with the Customer Qualification rules (fashion has them)
const SAREE = { ...JOB, business: 'Shejari', category: 'Saree shop', city: 'Dadar, Mumbai', scopeWebsite: 'shejari.example' };
const mapItem = (id, name, tags, website = null) => ({ name, website, phone: null, sourceUrl: `https://www.openstreetmap.org/node/${id}`, tags });
const FASH = { state: 'VERIFIED_PRESENT', detail: '3 nearby businesses from open map data.', source: COMP.source, items: [mapItem(1, 'Yeola Paithani', { shop: 'clothes', clothes: 'sari' }, 'https://yeola.example/'), mapItem(2, 'Raj Footwear', { shop: 'clothes' }, 'https://raj.example/'), mapItem(3, 'Manyavar', { shop: 'clothes', clothes: 'men' })] };
const ABOUT = { 'https://shejari.example': 'Paithani silk sarees and banarasi, bridal collection', 'https://yeola.example/': 'Paithani sarees', 'https://raj.example/': 'Footwear and shoes for men, women and kids', 'https://pooja.example/': 'Silk sarees and bridal collection' };
const aboutAnalyze = log => async u => { log.analyzed.push(u); return { findings: GOOD, links: [], rating: null, about: ABOUT[u] ?? '' }; };
({ deps, log } = harness({ competitors: { ...FASH, items: [...FASH.items, mapItem(4, 'Pooja Collection', { shop: 'clothes' }, 'https://pooja.example/')] } }));
out = await runJob(SAREE, { ...deps, analyze: aboutAnalyze(log) });
const sec = log.finish[0].report.competitors;
check(ENDED(out) && sec.items.map(i => i.name).sort().join() === 'Pooja Collection,Yeola Paithani' && sec.items.every(i => i.relevance === 'direct'), 'only competitors that sell what the client sells are listed, marked as direct, and a business whose own site shows sarees is promoted', sec.items.map(i => i.name));
check(log.analyzed.filter(u => u === 'https://raj.example/').length === 1, 'a listing whose goods are unknown from its tags has its website read once (to judge it, and not again for the comparison)', log.analyzed);
check(sec.rejected.some(x => x.name === 'Raj Footwear' && x.code === 'niche_mismatch' && x.reason && x.sourceUrl) && sec.reference.some(x => x.name === 'Manyavar'), 'a rejected business keeps its reason and source, and a chain is a reference, not a competitor', sec);
check(sec.screening.applied === true && sec.checkedAt === NOW(), 'the section says the screening was applied and when the lookup was made');

({ deps, log } = harness());
out = await runJob(JOB, deps);
check(log.finish[0].report.competitors.screening.applied === false && /no niche rules/i.test(log.finish[0].report.competitors.screening.note) && log.finish[0].report.competitors.items.length === 2, 'a trade without niche rules keeps the map list and says so');

({ deps, log } = harness({ competitors: { ...FASH, items: [mapItem(2, 'Raj Footwear', { shop: 'clothes' }, 'https://raj.example/')] } }));
out = await runJob(SAREE, { ...deps, analyze: async u => ({ findings: GOOD, links: [], rating: null, about: u.includes('raj') ? 'Footwear and shoes' : 'Paithani silk sarees' }) });
const none = log.finish[0].report.competitors;
check(none.state === 'NO_VERIFIED_RESULT' && none.items.length === 0 && /none could be shown to sell/i.test(none.detail), 'when every listing is rejected the section says no verified competitor, not "none exist"', none);

// ---- the per-job budget of site openings goes first to businesses already known to be competitors, then to judging unknown ones
const MANY = { ...FASH, items: [mapItem(1, 'Yeola Paithani', { shop: 'clothes', clothes: 'sari' }, 'https://yeola.example/'), ...[10, 11, 12, 13, 14].map(n => mapItem(n, 'Unknown Shop ' + n, { shop: 'clothes' }, `https://u${n}.example/`))] };
({ deps, log } = harness({ competitors: MANY }));
out = await runJob(SAREE, { ...deps, analyze: aboutAnalyze(log) });
check(log.analyzed.includes('https://yeola.example/') && log.analyzed.filter(u => u.includes('.example/') && u !== 'https://yeola.example/').length <= 3, 'a competitor already confirmed by its map tags is compared first; the unknown ones share the rest of the budget', log.analyzed);

// ---- reusing a saved report: whole when fresh, only the stale section otherwise, never for another client
const ISO = d => new Date(Date.parse(NOW()) - d * 864e5).toISOString();
const SAVED = (over = {}, days = {}) => ({ contactId: 'c1', jobId: 'old', createdAt: ISO(1), report: {
  business: { name: 'Smile Clinic', category: 'Dental', city: 'Pune', website: 'smile.example' },
  findings: [f('website', 'VERIFIED_PRESENT', { checkedAt: ISO(days.site ?? 1) }), f('booking', 'NOT_DETECTED', { checkedAt: ISO(days.site ?? 1) }), f('instagram', 'VERIFIED_PRESENT', { checkedAt: ISO(1) })],
  reviews: { state: 'VERIFIED_PRESENT', origin: 'website', rating: 4.6, count: 90, evidenceUrl: 'https://smile.example/', detail: null, checkedAt: ISO(1) },
  social: { instagramHandle: 'smile' },
  recommendations: [{ serviceCode: 'APPOINTO' }], toConfirm: [], sources: [{ url: 'https://smile.example/', title: 'Client website', provider: 'chromium', checkedAt: ISO(1) }],
  competitors: { state: 'VERIFIED_PRESENT', detail: 'old list', items: [{ name: 'Old Dental', website: null, phone: null, sourceUrl: null, signals: {}, note: null, checkedAt: ISO(days.comp ?? 1) }] } }, ...over });
const withSaved = (saved, over = {}) => { const h = harness(over); h.deps.savedFor = async () => saved; return h; };

({ deps, log } = withSaved(SAVED()));
out = await runJob(JOB, deps);
check(ENDED(out) && !log.analyzed.length && !log.discovered && !log.instagram && log.finish.length === 1, 'a fresh saved report of the same client is reused: nothing is researched again', { analyzed: log.analyzed, discovered: log.discovered });
check(log.finish[0].report.reusedFrom?.jobId === 'old' && log.finish[0].report.findings.length === 3 && log.finish[0].report.reusedFrom.refreshed.length === 0, 'the stored report says which report it reuses and that nothing was refreshed', log.finish[0].report.reusedFrom);

({ deps, log } = withSaved(SAVED({ jobId: 'mid', report: { ...SAVED().report, reusedFrom: { jobId: 'orig', savedAt: ISO(5), refreshed: [] } } })));
out = await runJob(JOB, deps);
check(log.finish[0].report.reusedFrom.jobId === 'orig' && log.finish[0].report.reusedFrom.savedAt === ISO(5), 'reusing a reused report keeps pointing at the original research and its date', log.finish[0].report.reusedFrom);

({ deps, log } = withSaved(SAVED({}, { comp: 40 })));
out = await runJob(JOB, deps);
const r1 = log.finish[0].report;
check(log.discovered === 1 && !log.analyzed.includes('https://smile.example') && r1.findings.find(x => x.key === 'website').checkedAt === ISO(1) && r1.reusedFrom.refreshed.join() === 'competitors', 'only the stale competitors are researched again; the client site is not opened', { analyzed: log.analyzed, refreshed: r1.reusedFrom?.refreshed });
check(r1.competitors.items.some(i => i.name === 'Dixit Dental') && !r1.competitors.items.some(i => i.name === 'Old Dental'), 'the new competitor list replaces the stale one');

({ deps, log } = withSaved(SAVED({}, { site: 30 })));
out = await runJob(JOB, deps);
check(log.analyzed[0] === 'https://smile.example' && log.finish[0].report.reusedFrom.refreshed.includes('website') && !log.discovered, 'a stale website check opens the client site again and leaves the competitors alone', { analyzed: log.analyzed, refreshed: log.finish[0].report.reusedFrom?.refreshed });

({ deps, log } = withSaved(SAVED(), { unableFor: 'https://new.example' }));
out = await runJob({ ...JOB, scopeWebsite: 'new.example' }, deps);
const r2 = log.finish[0].report;
check(r2.findings.find(x => x.key === 'website').state === 'UNABLE_TO_VERIFY' && !r2.findings.some(x => x.key === 'booking' && x.state === 'NOT_DETECTED') && !r2.findings.some(x => x.key === 'instagram' && x.state === 'VERIFIED_PRESENT') && r2.business.website === 'new.example', 'when the client website changed, the old sites findings are dropped, never carried over to the new site', r2.findings);

({ deps, log } = withSaved(SAVED({ contactId: 'someone-else' })));
out = await runJob(JOB, deps);
check(ENDED(out) && log.analyzed.length === 2 && log.discovered === 1 && !log.finish[0].report.reusedFrom, 'a report of another client is ignored: a full run happens', { analyzed: log.analyzed });

({ deps, log } = harness());
deps.savedFor = async () => { throw new Error('db down'); };
out = await runJob(JOB, deps);
check(ENDED(out) && log.analyzed.length === 2 && !log.finish[0].report.reusedFrom, 'if the saved report cannot be fetched, a full run happens');
check(log.finish[0].report.business.website === 'smile.example', 'a full run records the website it researched');

// ---- a website that is not this business: its pages never become recommendations
{
  const { deps: d2, log: l2 } = harness();
  await runJob({ ...JOB, business: "Kayani Bakery" }, d2);
  const r2 = l2.finish[0].report;
  check(r2.identity.confidence === "UNCERTAIN" && r2.findings.some(x => x.key === "booking" && x.state === "NOT_DETECTED"), "the pages of an unconfirmed website stay on screen", r2.identity);
  check(r2.recommendations.length === 0 && r2.toConfirm[0] === "website", "but no recommendation is built on them, and the website is the first thing to confirm", { recs: r2.recommendations, toConfirm: r2.toConfirm });
  check(log.finish[0].report.recommendations.length === 1 && log.finish[0].report.identity.confidence !== "UNCERTAIN", "a website that names the business keeps its recommendations");
}
// ---- COMPLETED vs PARTIAL (outcome)
{
  const f = (key, state) => ({ key, state });
  const ok = outcome({ findings: [f('website', 'VERIFIED_PRESENT'), f('instagram', 'REQUIRES_CONFIRMATION'), f('booking', 'NOT_DETECTED')], reviews: { state: 'REQUIRES_CONFIRMATION' }, competitors: { state: 'NO_VERIFIED_RESULT' } });
  check(ok.status === 'COMPLETED' && ok.note === null, 'nothing failed: Completed, even when some things were not found or are to confirm (they stay in the report)', ok);
  const bad = outcome({ findings: [f('website', 'UNABLE_TO_VERIFY'), f('booking', 'UNABLE_TO_VERIFY'), f('instagram', 'ACCESS_RESTRICTED')], competitors: { state: 'UNABLE_TO_VERIFY' } });
  check(bad.status === 'PARTIAL' && /the website/.test(bad.note) && /competitors/.test(bad.note) && !/Instagram/.test(bad.note), 'a site or service that did not answer: Partial, naming what (a platform that refuses access is not a failure)', bad);
}

console.log(`${passed} runner checks passed`);
