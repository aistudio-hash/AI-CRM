/**
 * Google Places details of a research report (server/ba/googlePlaces.ts) and how the research page shows them (src/lib/baResearch.ts withGoogleDetails).
 * Google's terms allow only place IDs to be stored, so the details are read live with the key on the server, and nothing here invents a value.
 */
import { OTHER_FIELDS, OWN_FIELDS, placeDetails, placeIdOf } from '../../server/ba/googlePlaces.js';
import { trustedReport, usesGooglePlaces, withGoogleDetails } from '../../src/lib/baResearch.js';
import type { BaResearchReport } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const link = (id: string) => `https://www.google.com/maps/place/?q=place_id:${id}`;
const OWN = 'ChIJkayani000001', RIVAL = 'ChIJrival0000001';

check(placeIdOf(link(OWN)) === OWN && placeIdOf('https://www.openstreetmap.org/node/1') === null && placeIdOf(`${link(OWN)}&x=1`) === null, 'only a link the research worker built gives a place ID');

// ---- the server lookup
{
  check(Object.keys(await placeDetails(OWN, [RIVAL], {}, (async () => { throw new Error('must not be called'); }) as unknown as typeof fetch)).length === 0, 'no GOOGLE_PLACES_API_KEY: Google is never asked');
  const calls: { url: string; mask: string; key: string }[] = [];
  const f = (async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, mask: init.headers['X-Goog-FieldMask'], key: init.headers['X-Goog-Api-Key'] });
    if (url.includes(OWN)) return new Response(JSON.stringify({ displayName: { text: 'Kayani Bakery' }, formattedAddress: 'Camp, Pune', rating: 4.5, userRatingCount: 18000, googleMapsUri: 'https://maps.google.com/?cid=1', businessStatus: 'OPERATIONAL' }));
    if (url.includes(RIVAL)) return new Response(JSON.stringify({ displayName: { text: 'Royal Bakery' } }));
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const d = await placeDetails(OWN, [RIVAL, RIVAL, 'bad id!', 'ChIJmissing00001'], { GOOGLE_PLACES_API_KEY: 'server-key' }, f);
  check(calls.length === 3 && calls.every(c => c.key === 'server-key'), 'each valid place ID is asked once, with the server\'s key (never sent to the browser)', calls);
  check(calls.find(c => c.url.includes(OWN))?.mask === OWN_FIELDS && calls.find(c => c.url.includes(RIVAL))?.mask === OTHER_FIELDS && !/rating|phone|website/i.test(OTHER_FIELDS) && !/reviews\b|phone/i.test(OWN_FIELDS), 'the client\'s listing asks for its rating and review count; competitors only Pro fields; no phone, no review text');
  check(d[OWN]?.rating === 4.5 && d[OWN]?.reviewCount === 18000 && d[RIVAL]?.name === 'Royal Bakery' && d[RIVAL]?.rating === null && !d.ChIJmissing00001, 'what Google answered is returned; a place Google did not answer for is left out, never guessed', d);
}

// ---- the page
{
  const at = '2026-12-05T10:00:00.000Z';
  const report: BaResearchReport = {
    business: { name: 'Kayani Bakery', category: 'Bakery', city: 'Pune', googlePlaceId: OWN },
    findings: [{ key: 'google_listing', state: 'VERIFIED_PRESENT', evidenceUrl: link(OWN), detail: 'Google Maps lists this business.', checkedAt: at }],
    reviews: { state: 'VERIFIED_PRESENT', origin: 'google', rating: null, count: null, placeId: OWN, evidenceUrl: link(OWN), detail: 'live', checkedAt: at },
    competitors: { state: 'VERIFIED_PRESENT', detail: '1 nearby', items: [{ name: '', website: null, phone: null, sourceUrl: link(RIVAL), signals: { website: 'REQUIRES_CONFIRMATION', booking: 'REQUIRES_CONFIRMATION', whatsapp: 'REQUIRES_CONFIRMATION', chat: 'REQUIRES_CONFIRMATION', mobile: 'REQUIRES_CONFIRMATION' }, checkedAt: at }],
      rejected: [{ name: '', reason: 'other trade', sourceUrl: link('ChIJother000001') }] },
    recommendations: [], toConfirm: [], sources: [],
  };
  check(usesGooglePlaces(report) && !usesGooglePlaces({ ...report, business: { name: 'x', category: null, city: null }, competitors: undefined }), 'the page asks for Google details only when the report names Google places');
  const shown = withGoogleDetails(report, { configured: true, places: { [OWN]: { name: 'Kayani Bakery', address: 'Camp, Pune', rating: 4.5, reviewCount: 18000, mapsUrl: 'https://maps.google.com/?cid=1', status: 'OPERATIONAL' }, [RIVAL]: { name: 'Royal Bakery', address: null, rating: null, reviewCount: null, mapsUrl: link(RIVAL), status: null } } })!;
  check(shown.competitors!.items[0].name === 'Royal Bakery' && shown.competitors!.rejected![0].name === 'Google Maps listing', 'competitor names come from Google live; one Google did not answer for says "Google Maps listing"');
  check(shown.reviews!.rating === 4.5 && shown.reviews!.count === 18000 && /18,000 reviews on Google Maps/.test(shown.reviews!.detail ?? ''), 'the client\'s rating and review count are shown from Google, read live', shown.reviews);
  check(report.reviews!.rating === null && report.competitors!.items[0].name === '', 'the stored report is not changed (nothing from Google is kept)');
  const off = withGoogleDetails(report, { configured: false, places: {} })!;
  check(off.reviews!.rating === null && off.competitors!.items[0].name === 'Google Maps listing', 'no server key: plain Google Maps links and no rating, never a guessed value');
  const unsure = trustedReport({ ...report, identity: { confidence: 'UNCERTAIN', evidence: [] }, findings: [...report.findings, { key: 'website', state: 'VERIFIED_PRESENT', evidenceUrl: 'https://x.example', detail: null, checkedAt: at }] })!;
  check(unsure.findings.find(f => f.key === 'google_listing')!.state === 'VERIFIED_PRESENT', 'a Google listing found through Google Places keeps its verdict when the website is not confirmed (it was not read from the website)');
}

console.log(`${passed} Google Places checks passed`);
