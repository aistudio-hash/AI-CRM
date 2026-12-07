// Business Associate research in n8n (server/ba/n8nResearch.ts): settings, the request sent to n8n, and the n8n report mapped onto the dashboard's report.
// A fake n8n, no network. The report fixture has the shape of the n8n "Check the report" output (Customer Qualification research engine).
import { businessTypeOf, mapN8nReport, n8nRequestBody, n8nResearchConfig, sendToN8n, type ResearchStart } from '../../server/ba/n8nResearch.js';

let passed = 0;
const check = (ok: boolean, label: string, extra?: unknown) => { if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log(`ok - ${label}`); };

// ---- settings: fail closed
const SECRET = 'x'.repeat(32);
const env = { N8N_RESEARCH_WEBHOOK_URL: 'https://n8n.example/webhook/crm', N8N_RESEARCH_SECRET: SECRET, N8N_RESEARCH_CALLBACK_URL: 'https://crm.example/api/v1/integrations/n8n/research' };
check(n8nResearchConfig({}) === null, 'no settings: research is not connected (refuses instead of waiting for a PC worker)');
check(n8nResearchConfig({ ...env, N8N_RESEARCH_SECRET: 'short' }) === null, 'a secret shorter than 24 characters is refused');
check(n8nResearchConfig({ ...env, N8N_RESEARCH_WEBHOOK_URL: 'http://n8n.example/x' }) === null, 'a webhook that is not https is refused');
const cfg = n8nResearchConfig(env)!;
check(cfg?.secret === SECRET, 'all three settings: connected');

// ---- the request
const start: ResearchStart = { jobId: '11111111-1111-4111-8111-111111111111', contactId: 'c', business: 'Cake of The Day', category: 'Bakery', city: 'Kharghar', address: 'Sector 7', scopeWebsite: null, retry: false };
const body = n8nRequestBody(start);
check(body.crmJobId === start.jobId && body.businessType === 'food' && body.category === 'Bakery' && body.language === 'en' && body.website === '', 'the request carries the CRM job id, the n8n business type, the category and English');
check(!('phone' in body), 'no phone number is sent to n8n');
check(businessTypeOf('Unisex Salon & Spa') === 'salon' && businessTypeOf('Dental clinic') === 'clinic' && businessTypeOf(null) === 'other' && businessTypeOf('Hardware') === 'other', 'business categories map to the n8n types, anything else is "other"');

const calls: { url: string; init: RequestInit }[] = [];
const n8n = (status: number, json: unknown) => (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(json), { status }); }) as unknown as typeof fetch;
check(await sendToN8n(cfg, start, n8n(200, { ok: true, jobId: 'JOB-1' })) === null, 'n8n accepted the job');
const sent = calls[0];
check(sent.url === env.N8N_RESEARCH_WEBHOOK_URL && (sent.init.headers as Record<string, string>)['x-amuwa-research-secret'] === SECRET, 'the webhook is called with the shared secret header');
check(JSON.parse(String(sent.init.body)).callbackUrl === env.N8N_RESEARCH_CALLBACK_URL, 'n8n is told where to send the report back');
check(/too many requests/.test((await sendToN8n(cfg, start, n8n(400, { ok: false, reason: 'too many requests right now' }))) ?? ''), 'n8n refusing: the reason is kept for the failed job');
check(/could not be reached/.test((await sendToN8n(cfg, start, (async () => { throw new Error('offline'); }) as unknown as typeof fetch)) ?? ''), 'n8n unreachable: a clear reason, never thrown');

// ---- the report
const catalogue = [{ code: 'AI_WEBSITE', name: 'AI Website' }, { code: 'WHATSAPP_API', name: 'WhatsApp API' }, { code: 'APPOINTO', name: 'Appointo' }, { code: 'AI_QR', name: 'AIQR' }, { code: 'AI_CRM', name: 'AI CRM' }, { code: 'GBP_MANAGEMENT', name: 'Google Business Profile' }];
const NOW = '2026-12-07T10:00:00.000Z';
const withSite = {
  headline: 'Cake of The Day: loved locally, quiet online', summary: 'Found on Zomato with 4.3 from 120 reviews.', researchedWith: 'Claude (Haiku search, Sonnet writing) with web search', retrievedAt: '2026-12-07T09:59:00.000Z',
  identity: { status: 'verified', found: true, note: ['We found your business online.'] },
  website: { url: 'https://cakeoftheday.example/', status: 'verified', checked: true, features: { whatsapp: 'not_seen', booking: 'not_seen', form: 'seen', ordering: 'unknown', phoneFit: 'seen', social: 'seen' } },
  instagram: { handle: 'cakeoftheday', handleSource: 'website', followers: 2100, followersText: '2,100 followers', sourceUrl: 'https://www.instagram.com/cakeoftheday/', linkedFromWebsite: true },
  presence: { listings: [{ site: 'Zomato', rating: 4.3, reviews: 120, sourceUrl: 'https://www.zomato.com/x', checkedOn: '2026-12-07' }, { site: 'Google', rating: 4.6, reviews: 88, sourceUrl: 'https://maps.app.goo.gl/abc', checkedOn: '2026-12-07' }] },
  competitors: [{ name: 'Sweet Spot', sourceUrl: 'https://sweetspot.example/', website: 'https://sweetspot.example/', compare: 'Takes orders on WhatsApp' }],
  adjacentCompetitors: [], nationalBrands: [{ name: 'Big Chain Cakes', reason: 'national brand' }], rejectedCompetitors: [{ name: 'Cake Hut Pune', reason: 'another city', sourceUrl: 'https://cakehut.example/' }],
  nearby: [{ name: 'Sweet Spot', distance: 120, sourceUrl: 'https://www.openstreetmap.org/node/1' }, { name: 'Bake House', distance: 300, sourceUrl: 'https://www.openstreetmap.org/node/2' }],
  strengths: [{ title: 'Busy on Zomato', detail: '4.3 from 120 reviews', evidenceIds: ['E1'] }],
  weaknesses: [], opportunities: [{ title: 'No WhatsApp button on the homepage', detail: 'We did not see it on the homepage.', evidenceIds: ['E2'] }], unknowns: [],
  evidence: [{ id: 'E1', url: 'https://www.zomato.com/x', title: 'Cake of The Day on Zomato', platform: 'Zomato', retrievedAt: '2026-12-07T09:58:00.000Z', excerpt: 'long text' }, { id: 'E2', url: 'https://cakeoftheday.example/', title: 'Home' }, { id: 'E3', url: 'javascript:alert(1)', title: 'bad' }],
  audit: { big: 'x'.repeat(5000) }, searchResults: 5
};
const r = mapN8nReport(withSite, { businessName: 'Cake of The Day', city: 'Kharghar', category: 'Bakery' }, catalogue, NOW);
const f = (k: string) => r.findings.find(x => x.key === k);
check(f('website')?.state === 'VERIFIED_PRESENT' && f('website')?.evidenceUrl === 'https://cakeoftheday.example/', 'a website the research opened is verified, with its address');
check(f('whatsapp')?.state === 'NOT_DETECTED' && f('contact_form')?.state === 'VERIFIED_PRESENT' && f('ecommerce')?.state === 'REQUIRES_CONFIRMATION' && f('mobile')?.state === 'VERIFIED_PRESENT', 'homepage checks map seen / not seen / unknown onto the dashboard states');
check(!f('chat'), 'n8n does not check for a chatbot: no chat finding is made up');
check(f('instagram')?.state === 'VERIFIED_PRESENT' && r.social?.instagramHandle === 'cakeoftheday' && /2,100 followers/.test(f('instagram')?.detail ?? ''), 'an Instagram account linked from the website is verified, with followers');
check(f('google_listing')?.state === 'VERIFIED_PRESENT' && r.reviews?.origin === 'google' && r.reviews.rating === 4.6 && r.reviews.count === 88, 'a Google listing in the results gives the Google rating and review count');
check(r.summary?.ratings.length === 2 && r.summary.ratings[0].site === 'Zomato', 'ratings on other listing sites are kept with their source');
check(r.recommendations.some(x => x.serviceCode === 'WHATSAPP_API') && !r.recommendations.some(x => x.serviceCode === 'APPOINTO'), 'recommendations come from the CRM rules and catalogue (no booking product for a bakery)');
check(r.recommendations.every(x => catalogue.some(c => c.code === x.serviceCode)), 'every recommended product is in the Amuwa catalogue');
check(r.toConfirm.includes('ecommerce'), 'what could not be checked is to confirm with the client');
check(r.competitors?.items.map(x => x.name).join('|') === 'Sweet Spot|Bake House' && r.competitors.items[0].relevance === 'direct', 'competitors: named ones first, nearby map businesses after, no duplicate');
check(r.competitors?.items[1].signals.whatsapp === 'REQUIRES_CONFIRMATION', 'a competitor channel n8n did not check is "to confirm", never a gap');
check(r.competitors?.reference?.[0].name === 'Big Chain Cakes' && r.competitors.rejected?.[0].name === 'Cake Hut Pune', 'national brands and rejected names are kept apart');
check(r.identity?.confidence === 'CONFIRMED', 'business found and its website read: identity confirmed');
check(r.sources.length === 2 && r.sources.every(s => s.url.startsWith('http')), 'sources keep only web addresses (a javascript: link is dropped)');
check(r.summary?.headline.startsWith('Cake of The Day') && r.summary.strengths[0].sourceUrl === 'https://www.zomato.com/x' && r.summary.opportunities[0].sourceUrl === 'https://cakeoftheday.example/', 'the written summary keeps each point with the source it came from');
check(!JSON.stringify(r).includes('long text') && !('audit' in r) && JSON.stringify(r).length < 200000, 'raw search text and the audit are not stored; the report stays under the database limit');

const empty = mapN8nReport({ identity: { status: 'not_found', note: ['We did not find your business.'] }, website: { status: 'not_found', checked: false }, instagram: { handle: '' } }, { businessName: 'Nobody Shop', city: 'Pune' }, catalogue, NOW);
check(empty.findings.find(x => x.key === 'website')?.state === 'NO_VERIFIED_RESULT' && empty.recommendations.some(x => x.serviceCode === 'AI_WEBSITE'), 'no website found: "no verified website", with the AI Website recommendation');
check(empty.findings.find(x => x.key === 'instagram')?.state === 'REQUIRES_CONFIRMATION' && empty.findings.find(x => x.key === 'google_listing')?.state === 'REQUIRES_CONFIRMATION', 'nothing found on Instagram or Google is "ask the client", never "has none"');
check(empty.identity?.confidence === 'UNCERTAIN' && empty.competitors?.state === 'NO_VERIFIED_RESULT' && !empty.reviews, 'business not found: identity uncertain, no competitors, no rating made up');
check(empty.findings.length === 3, 'with no website read, no homepage check is reported');

const searched = mapN8nReport({ identity: { status: 'verified' }, website: { status: 'not_found' }, instagram: { handle: 'nobodyshop', handleSource: 'search', linkedFromWebsite: false } }, { businessName: 'Nobody Shop' }, catalogue, NOW);
check(searched.findings.find(x => x.key === 'instagram')?.state === 'REQUIRES_CONFIRMATION' && searched.identity?.confidence === 'LIKELY', 'an Instagram account found only by search is a possible match to confirm');

console.log(`${passed} n8n research checks passed`);
