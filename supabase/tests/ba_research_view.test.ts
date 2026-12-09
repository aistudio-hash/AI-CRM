/**
 * Business Associate research screen helpers (src/lib/baResearch.ts): the wording of each research state, the completeness figure and the top summary cards.
 * A card shows a value only when a stored finding backs it; "not researched" is never turned into "none".
 */
import { comparisonTable, competitorAdvantagesOf, competitorInsights, completeness, failedChecks, findingLabel, googleReviewsLink, STATE_TEXT, summaryCards, workerOfflineSuspected } from '../../src/lib/baResearch.js';
import type { BaResearchReport, ResearchCompetitor, ResearchFinding } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

const NOW = '2026-12-03T10:00:00.000Z';
const f = (key: ResearchFinding['key'], state: ResearchFinding['state']): ResearchFinding => ({ key, state, evidenceUrl: 'https://acme.example/', detail: null, checkedAt: NOW });
const report = (findings: ResearchFinding[], extra: Partial<BaResearchReport> = {}): BaResearchReport => ({ findings, recommendations: [], toConfirm: [], sources: [], ...extra });

check(STATE_TEXT.NOT_DETECTED === 'Not detected' && STATE_TEXT.NO_VERIFIED_RESULT === 'No verified result found' && STATE_TEXT.UNABLE_TO_VERIFY === 'Unable to verify' && STATE_TEXT.REQUIRES_CONFIRMATION === 'Requires manual confirmation', 'the states are worded as the owner asked');
check(Object.values(STATE_TEXT).every(t => !/\b(no|none|does not have|lacks)\b/i.test(t.replace('No verified result found', ''))), 'no state claims the client has none');
check(findingLabel('booking') === 'Online appointment booking' && findingLabel('google_listing') === 'Google Business Profile', 'findings have readable names');

// ---- completeness: only findings that reached a verdict count; unable / restricted / needs confirmation do not
let c = completeness(report([f('website', 'VERIFIED_PRESENT'), f('booking', 'NOT_DETECTED'), f('whatsapp', 'UNABLE_TO_VERIFY'), f('chat', 'ACCESS_RESTRICTED'), f('ecommerce', 'NOT_APPLICABLE')]));
check(c.resolved === 3 && c.total === 11 && c.percent === 27, 'completeness counts the findings that reached a verdict out of everything looked for', c);
check(completeness(null).resolved === 0 && completeness(null).percent === 0, 'no report: nothing is complete');

// ---- summary cards
let cards = summaryCards(null);
check(cards.length === 8 && cards.every(x => x.value === 'Not researched yet' || x.label === 'Competitors identified' || x.label === 'Digital opportunities'), 'before any research no card shows a value', cards);
cards = summaryCards(report([f('website', 'VERIFIED_PRESENT'), f('instagram', 'ACCESS_RESTRICTED')], { recommendations: [{} as never, {} as never] }));
const val = (label: string) => cards.find(x => x.label === label)?.value;
check(val('Website') === 'Found' && val('Instagram') === 'Access restricted' && val('Digital opportunities') === '2', 'cards show a stored finding as found, restricted or counted', cards);
check(val('Google rating') === 'Not researched yet' && val('Google reviews') === 'Not researched yet' && val('Competitors identified') === 'Not researched yet', 'a figure with no stored source is never filled in');
cards = summaryCards(report([f('website', 'NO_VERIFIED_RESULT')]));
check(val('Website') !== 'Found' && cards.find(x => x.label === 'Website')?.value === 'No verified website found', 'no verified website is worded as the research result, not as a fact about the client');

// ---- Google rating and reviews: shown only when a stored reading backs them, and labelled with where they came from
const rev = (over: Partial<NonNullable<BaResearchReport['reviews']>> = {}): NonNullable<BaResearchReport['reviews']> => ({ state: 'VERIFIED_PRESENT', origin: 'website', rating: 4.8, count: 120, evidenceUrl: 'https://acme.example/', detail: "Stated on the client's website: 4.8 from 120 reviews. Not checked on Google.", checkedAt: NOW, ...over });
cards = summaryCards(report([f('website', 'VERIFIED_PRESENT'), f('instagram', 'VERIFIED_PRESENT')], { reviews: rev() }));
check(val('Instagram') === 'Found' && val('Google rating') === "4.8 / 5 (stated on the client's website)" && val('Google reviews') === "120 (stated on the client's website)", 'a rating the website states is shown, labelled as its own statement by the website', cards);
cards = summaryCards(report([f('website', 'VERIFIED_PRESENT')], { reviews: rev({ rating: 4.5, count: null }) }));
check(val('Google rating') === "4.5 / 5 (stated on the client's website)" && val('Google reviews') === 'Requires manual confirmation', 'a rating with no stated count leaves the count to confirm', cards);
cards = summaryCards(report([f('website', 'VERIFIED_PRESENT')], { reviews: rev({ state: 'REQUIRES_CONFIRMATION', rating: null, count: null, detail: null }) }));
check(val('Google rating') === 'Requires manual confirmation' && val('Google reviews') === 'Requires manual confirmation', 'no stated rating: to confirm with the client, never zero or "no reviews"', cards);
cards = summaryCards(report([f('website', 'VERIFIED_PRESENT')], { reviews: rev({ origin: 'google' }) }));
check(val('Google rating') === '4.8 / 5 (on Google)' && val('Google reviews') === '120 (on Google)', 'a rating read from Google itself is labelled as such', cards);

// ---- "Open Google Reviews": the official Google Maps URL, never a scraped value
const gl = (extra: Partial<BaResearchReport> = {}, findings: ResearchFinding[] = [f('website', 'VERIFIED_PRESENT')]) => googleReviewsLink(report(findings, { business: { name: '[SAMPLE] Smile Dental & Co', category: 'Dental clinic', city: 'Pune' }, ...extra }));
check(gl()?.startsWith('https://www.google.com/maps/search/?api=1&query=') && decodeURIComponent(gl()!.split('query=')[1]) === 'Smile Dental & Co Pune', 'with no listing link the button opens a Google Maps search for the business name and city (the test tag is dropped, characters are encoded)', gl());
check(gl({}, [{ ...f('google_listing', 'VERIFIED_PRESENT'), evidenceUrl: 'https://g.page/smile' }]) === 'https://g.page/smile', 'a listing link given by the clients own website is opened as it is');
check(gl({}, [{ ...f('google_listing', 'VERIFIED_PRESENT'), evidenceUrl: 'javascript:alert(1)' }])?.startsWith('https://www.google.com/maps/search/'), 'an unsafe stored address is never used');
check(googleReviewsLink(report([f('website', 'VERIFIED_PRESENT')], { business: { name: '', category: null, city: 'Pune' } })) === null && googleReviewsLink(null) === null, 'with no business name or no report there is no link');
check(!/query=[^&]*(%40|@|\+91|\d{10})/.test(gl() ?? ''), 'no phone number or e-mail goes into the link');

// ---- competitors: the count and the comparison table come only from the stored lookup
const comp = (name: string, website: string | null, s: Partial<ResearchCompetitor['signals']> = {}): ResearchCompetitor => ({
  name, website, phone: null, sourceUrl: 'https://www.openstreetmap.org/node/1', checkedAt: NOW,
  signals: { website: website ? 'VERIFIED_PRESENT' : 'REQUIRES_CONFIRMATION', booking: 'REQUIRES_CONFIRMATION', whatsapp: 'REQUIRES_CONFIRMATION', chat: 'REQUIRES_CONFIRMATION', mobile: 'REQUIRES_CONFIRMATION', ...s }
});
const own = [f('website', 'VERIFIED_PRESENT'), f('booking', 'NOT_DETECTED'), f('whatsapp', 'VERIFIED_PRESENT'), f('chat', 'NOT_DETECTED')];
const items = [comp('Dixit Dental', 'https://d.example', { booking: 'VERIFIED_PRESENT', whatsapp: 'NOT_DETECTED', chat: 'NOT_DETECTED' }), comp('Alt Dental', 'https://a.example', { booking: 'VERIFIED_PRESENT', chat: 'UNABLE_TO_VERIFY' }), comp('No Site Dental', null)];
const withComp = report(own, { competitors: { state: 'VERIFIED_PRESENT', detail: null, items } });
check(summaryCards(withComp).find(x => x.label === 'Competitors identified')?.value === '3', 'the competitors card counts the businesses found in the stored lookup');
check(summaryCards(report(own, { competitors: { state: 'NO_VERIFIED_RESULT', detail: null, items: [] } })).find(x => x.label === 'Competitors identified')?.value === 'No verified result found', 'an empty lookup says so in the research wording, not "0 competitors"');
check(summaryCards(report(own, { competitors: { state: 'REQUIRES_CONFIRMATION', detail: 'x', items: [] } })).find(x => x.label === 'Competitors identified')?.value === 'Requires manual confirmation', 'a lookup that could not be made shows its state');

const table = comparisonTable(withComp);
check(table?.rows.length === 4 && table.rows[0].isClient && table.rows[0].name === 'This client' && table.columns.map(c => c.key).join() === 'website,booking,whatsapp,chat,ecommerce,instagram,google_listing,mobile', 'the table has the client first, then each competitor, with the eight comparison columns', table?.rows.map(r => r.name));
check(table?.rows[0].cells.join() === 'VERIFIED_PRESENT,NOT_DETECTED,VERIFIED_PRESENT,NOT_DETECTED,REQUIRES_CONFIRMATION,REQUIRES_CONFIRMATION,REQUIRES_CONFIRMATION,REQUIRES_CONFIRMATION' && table.rows[3].cells.every(c => c === 'REQUIRES_CONFIRMATION' || c === 'VERIFIED_PRESENT') === true, 'cells carry the stored state; a column nobody checked is to confirm', table?.rows[0].cells);
const withNote = comparisonTable(report(own, { competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [{ ...comp('Gone Dental', 'https://g.example', { website: 'UNABLE_TO_VERIFY' }), note: 'The address was not found.' }, comp('Fine Dental', 'https://f.example', { website: 'VERIFIED_PRESENT' })] } }));
check(withNote?.rows[1].note === 'The address was not found.' && withNote.rows[2].note === null && withNote.rows[0].note === null, 'a competitor row carries the reason its site could not be checked; other rows have none', withNote?.rows.map(r => r.note));
check(comparisonTable(null) === null && comparisonTable(report(own)) === null && comparisonTable(report(own, { competitors: { state: 'REQUIRES_CONFIRMATION', detail: 'x', items: [] } })) === null, 'no stored competitors: no table');

const insights = competitorInsights(withComp);
check(insights.length === 1 && /2 of 2/.test(insights[0]) && /online appointment booking/.test(insights[0]) && /not detected/i.test(insights[0]), 'an insight is written only where competitors show something the client page did not, with real counts', insights);
check(!insights.some(i => /chat/i.test(i)), 'a column where no competitor showed it gives no insight (an unverifiable one is not counted)');
check(competitorInsights(report([f('website', 'VERIFIED_PRESENT'), f('booking', 'UNABLE_TO_VERIFY')], { competitors: { state: 'VERIFIED_PRESENT', detail: null, items } })).length === 0, 'when the client page could not be checked there is no comparison to draw');
check(competitorInsights(null).length === 0, 'no report: no insights');

// ---- failed checks: only what could not be reached and may work next time (never "to confirm" or "restricted")
check(failedChecks(null).length === 0 && failedChecks(report([f('website', 'VERIFIED_PRESENT'), f('booking', 'NOT_DETECTED')])).length === 0, 'no report, or nothing failed: nothing to retry');
const failed = failedChecks(report([f('website', 'UNABLE_TO_VERIFY'), f('chat', 'ACCESS_RESTRICTED'), f('mobile', 'REQUIRES_CONFIRMATION'), f('booking', 'UNABLE_TO_VERIFY')], {
  competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [comp('Alt Dental', 'https://a.example', { website: 'UNABLE_TO_VERIFY' }), comp('Dixit Dental', 'https://d.example'), comp('No Site Dental', null)] }
}));
check(failed.join('|') === 'Website|Online appointment booking|Competitor website: Alt Dental', 'unable-to-verify findings and competitor sites are listed; restricted, to-confirm and no-website ones are not', failed);
check(failedChecks(report([f('website', 'VERIFIED_PRESENT')], { competitors: { state: 'UNABLE_TO_VERIFY', detail: 'busy', items: [] } })).join('|') === 'Competitor lookup', 'a failed competitor lookup is one retryable check');

// ---- the worker may be offline
const t = (min: number) => new Date(Date.parse(NOW) - min * 60_000).toISOString();
check(workerOfflineSuspected({ status: 'QUEUED', createdAt: t(3) }, Date.parse(NOW)) === false && workerOfflineSuspected({ status: 'QUEUED', createdAt: t(6) }, Date.parse(NOW)) === true, 'a job waiting more than 5 minutes suggests the research worker is not running');
check(workerOfflineSuspected({ status: 'IN_PROGRESS', createdAt: t(60), startedAt: t(5) }, Date.parse(NOW)) === false && workerOfflineSuspected(null, Date.parse(NOW)) === false, 'a job running for a few minutes or no job shows no notice');
check(workerOfflineSuspected({ status: 'IN_PROGRESS', createdAt: t(60), startedAt: t(16) }, Date.parse(NOW)) === true, 'a job still running after 15 minutes did not report back: the notice shows');

// ---- a "related" business (the niche rules judged it close, not the same) is never counted or pitched as a competitor
const related = { ...comp('Related Boutique', 'https://r.example', { booking: 'VERIFIED_PRESENT' }), relevance: 'adjacent' as const, reason: 'related' };
const direct = (n: string, w: string) => ({ ...comp(n, w, { booking: 'VERIFIED_PRESENT' }), relevance: 'direct' as const, reason: 'sells the same' });
const mixed = report(own, { competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [direct('Direct A', 'https://da.example'), direct('Direct B', 'https://db.example'), related] } });
check(summaryCards(mixed).find(x => x.label === 'Competitors identified')?.value === '2', 'the competitors card counts only direct competitors, not related businesses', summaryCards(mixed).find(x => x.label === 'Competitors identified'));
const mixedInsight = competitorInsights(mixed);
check(mixedInsight.length === 1 && /2 of 2/.test(mixedInsight[0]), 'a pitch sentence about competitors is built from direct competitors only', mixedInsight);
check(comparisonTable(mixed)!.rows.some(r => r.name === 'Related Boutique (related business)') && comparisonTable(mixed)!.rows.some(r => r.name === 'Direct A'), 'a related business stays in the table but is labelled as related');

// ---- BA competitor research (8 Dec 2026): what competitors have, from reports old and new
const oldAdv = competitorAdvantagesOf(withComp);
check(oldAdv.length === 1 && oldAdv[0].key === 'booking' && oldAdv[0].kind === 'gap' && oldAdv[0].competitors.join() === 'Dixit Dental,Alt Dental', 'a report stored before the change (no new columns) still gives its verified gap, and no crash', oldAdv);
const igComp = { ...comp('Insta Dental', 'https://i.example', { booking: 'VERIFIED_PRESENT' }), moreSignals: { instagram: 'VERIFIED_PRESENT' as const }, signalEvidence: { instagram: 'https://www.instagram.com/insta/' } };
const askAdv = competitorAdvantagesOf(report([...own, f('instagram', 'REQUIRES_CONFIRMATION')], { competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [igComp] } }));
check(askAdv.find(a => a.key === 'instagram')?.kind === 'ask' && askAdv.find(a => a.key === 'instagram')?.evidence[0].url === 'https://www.instagram.com/insta/', 'Instagram the client may have: "ask the client", never a gap', askAdv);
check(askAdv[0].kind === 'gap', 'verified gaps come before the questions');
const unverifiedOnly = competitorAdvantagesOf(report(own, { competitors: { state: 'VERIFIED_PRESENT', detail: null, items: [{ ...comp('Map Only', 'https://m.example', { booking: 'VERIFIED_PRESENT' }), confidence: 'UNVERIFIED' as const }] } }));
check(unverifiedOnly.length === 0, 'an unverified map listing is never used as a competitor advantage');
check(competitorAdvantagesOf(null).length === 0, 'no report: nothing');

console.log(`${passed} research view checks passed`);
