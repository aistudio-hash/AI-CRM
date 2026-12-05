/**
 * Business Associate Digital Profile (server/ba/digitalProfile.ts, src/lib/baDigitalProfile.ts): the website address rules, what is read from a
 * page, the social links, the fetching rules and the "observed gaps". No network and no database: pages are fixtures, the fetcher is a fake.
 */
import { analyzeHtml, chooseWebsite, findSocialLinks, mergeSocial, normaliseWebsite, runWebsiteCheck, socialFromSources } from '../../server/ba/digitalProfile.js';
import { BlockedTargetError, type safeGet, type SafeResponse } from '../../server/net/safeFetch.js';
import { AppError } from '../../server/http/errors.js';
import { BusinessAssociateService } from '../../server/services/BusinessAssociateService.js';
import type { BusinessAssociateRepository, DigitalProfileBegin } from '../../server/repositories/BusinessAssociateRepository.js';
import type { StorageRepository } from '../../server/repositories/StorageRepository.js';
import { baDigitalProfileSchema } from '../../shared/validation.js';
import { observedGaps, STATUS_TEXT, statusText } from '../../src/lib/baDigitalProfile.js';
import type { BaDigitalAnalysis, DpCheck, DpSocial } from '../../shared/contracts.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

const NOW = '2026-12-03T10:00:00.000Z';
const PAGE = 'https://acme.example/';
const by = (cs: DpCheck[], key: string) => cs.find(c => c.key === key);
const LOREM = 'We bake fresh cakes and bread every morning in our Pune shop. '.repeat(8);

// ---- the website address
check(normaliseWebsite('  Example.COM/Shop ') === 'https://example.com/Shop', 'a bare address gets https and a lower-case host');
check(normaliseWebsite('http://example.com')?.startsWith('http://') === true, 'an http address stays http');
for (const bad of ['', '   ', 'localhost', '10.0.0.5', 'http://192.168.1.1/', 'http://user:pw@example.com', 'javascript:alert(1)', 'ftp://example.com', 'https://example.com:8443', 'intranet', 'data:text/html,x']) {
  check(normaliseWebsite(bad) === null, `refused: ${JSON.stringify(bad)}`);
}

// ---- a full page: every signal is found
const FULL = `<!doctype html><html><head><title>Acme Cakes | Pune bakery</title>
<meta name="description" content="Fresh cakes in Pune">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="https://acme.example/">
<meta property="og:title" content="Acme Cakes">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Acme"}</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>
<script src="https://embed.tawk.to/abc/def"></script>
<script src="https://cdn.shopify.com/s/files/app.js"></script>
</head><body><p>${LOREM}</p>
<form action="/contact"><input type="email" name="email"><textarea name="message"></textarea></form>
<a href="https://wa.me/919811234561">WhatsApp</a><a href="tel:+919811234561">Call</a><a href="mailto:hi@acme.example">Mail</a>
<a href="https://calendly.com/acme">Book</a><a href="https://instagram.com/acme_cakes">Instagram</a></body></html>`;
let r = analyzeHtml(FULL, PAGE, NOW);
const KEYS = ['title', 'meta_description', 'canonical', 'open_graph', 'structured_data', 'viewport', 'contact_form', 'whatsapp', 'phone_link', 'email_link', 'chat_widget', 'booking', 'online_shop', 'analytics'];
check(KEYS.every(k => by(r.checks, k)?.status === 'FOUND'), 'a full page: every check is found', r.checks.map(c => `${c.key}:${c.status}`));
check(!r.jsRendered, 'a full page does not build itself with JavaScript');
check(by(r.checks, 'title')?.detail === 'Acme Cakes | Pune bakery', 'the title is the detail');
check(by(r.checks, 'chat_widget')?.detail === 'Tawk.to' && by(r.checks, 'booking')?.detail === 'Calendly' && by(r.checks, 'online_shop')?.detail === 'Shopify', 'tools are named when recognised');
check(by(r.checks, 'structured_data')?.detail?.includes('LocalBusiness'), 'structured data names its type');
check(r.checks.every(c => c.checkedAt === NOW && c.evidenceUrl === PAGE && c.label.length > 0), 'every check carries its label, evidence address and time');
check(new Set(r.checks.map(c => c.key)).size === r.checks.length && r.checks.length === KEYS.length, 'one check per key, no extras');

// ---- a bare static page: absent signals are "not found on the home page"
r = analyzeHtml(`<html><head><title>Plain Co</title></head><body><p>${LOREM}</p></body></html>`, PAGE, NOW);
check(by(r.checks, 'title')?.status === 'FOUND', 'bare page: the title is found');
check(['meta_description', 'viewport', 'contact_form', 'whatsapp', 'chat_widget', 'booking', 'online_shop', 'analytics'].every(k => by(r.checks, k)?.status === 'NOT_FOUND'), 'bare page: absent signals are NOT_FOUND', r.checks.map(c => `${c.key}:${c.status}`));
check(!r.jsRendered, 'bare page: not JavaScript-built');

// ---- a JavaScript shell: absence proves nothing
r = analyzeHtml('<html><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>', PAGE, NOW);
check(r.jsRendered, 'a JavaScript shell is recognised');
check(by(r.checks, 'title')?.status === 'FOUND', 'what is in the HTML is still found');
check(['viewport', 'contact_form', 'whatsapp', 'chat_widget', 'booking', 'online_shop'].every(k => by(r.checks, k)?.status === 'UNKNOWN') && !r.checks.some(c => c.status === 'NOT_FOUND'), 'a JavaScript shell: nothing is "not found", it is unknown', r.checks.map(c => `${c.key}:${c.status}`));

// ---- hostile input
let t0 = Date.now();
analyzeHtml('<a '.repeat(700_000), PAGE, NOW); findSocialLinks('<a '.repeat(700_000), PAGE);
check(Date.now() - t0 < 1500, '2 MB of unclosed tags is read in well under 1.5 s', Date.now() - t0);
t0 = Date.now();
const many = '<a href="https://instagram.com/acme_cakes">x</a>'.repeat(40_000);
analyzeHtml(many, PAGE, NOW); findSocialLinks(many, PAGE);
check(Date.now() - t0 < 1500, '40,000 links are read in well under 1.5 s', Date.now() - t0);
t0 = Date.now();
analyzeHtml('<title>'.repeat(250_000) + '<script>'.repeat(100_000), PAGE, NOW);
check(Date.now() - t0 < 1500, 'unclosed title and script tags do not slow it down', Date.now() - t0);
r = analyzeHtml('<html><head><title><script>alert(1)</script></title></head><body></body></html>', PAGE, NOW);
check(by(r.checks, 'title')?.detail?.includes('alert(1)') && by(r.checks, 'title')?.status === 'FOUND', 'markup in a title stays plain text');
r = analyzeHtml(`<html><head><title>${'T'.repeat(5000)}</title></head><body></body></html>`, PAGE, NOW);
check((by(r.checks, 'title')?.detail?.length ?? 0) <= 200, 'a 5,000-character title is clipped to 200');

// ---- social links
const SOC = `<a href="https://instagram.com/acme_cakes">i</a><a href="https://www.facebook.com/acmecakes">f</a>
<a href="https://www.linkedin.com/company/acme-cakes/">l</a><a href="https://www.youtube.com/@acmecakes">y</a><a href="https://x.com/acme">x</a>
<a href="https://www.facebook.com/sharer/sharer.php?u=https://acme.example">share</a><a href="https://instagram.com/p/AbC123/">post</a>
<a href="https://twitter.com/intent/tweet?text=hi">tweet</a><a href="https://instagram.com/acme_cakes?hl=en">again</a><a href="//www.pinterest.com/acmecakes/">p</a><a href="/about">about</a>`;
const soc = findSocialLinks(SOC, PAGE);
const has = (p: string, h: string) => soc.some(s => s.platform === p && s.handle === h);
check(has('INSTAGRAM', 'acme_cakes') && has('FACEBOOK', 'acmecakes') && has('LINKEDIN', 'acme-cakes') && has('YOUTUBE', '@acmecakes') && has('X', 'acme') && has('PINTEREST', 'acmecakes'), 'profiles of each platform are found with their handle', soc);
check(soc.length === 6, 'share buttons, post links and duplicates are not profiles', soc);
check(soc.every(s => s.source === 'WEBSITE' && s.sourceUrl === PAGE && /^https:\/\//.test(s.url) && !s.url.includes('?')), 'each link names its source and has no query');
const fromRes = socialFromSources([{ url: 'https://www.instagram.com/acme_cakes/', title: 'Acme' }, { url: 'https://example.org/page' }, { url: 'https://www.justdial.com/acme' }]);
check(fromRes.length === 1 && fromRes[0].source === 'RESEARCH' && fromRes[0].sourceUrl === 'https://www.instagram.com/acme_cakes/', 'research sources give social profiles only, with their own address as the source', fromRes);

// ---- observed gaps
const mk = (key: string, status: DpCheck['status']): DpCheck => ({ key, group: 'TOOLS', label: key, status, detail: null, evidenceUrl: PAGE, checkedAt: NOW });
const gaps = observedGaps([mk('whatsapp', 'NOT_FOUND'), mk('booking', 'NOT_FOUND'), mk('viewport', 'UNKNOWN'), mk('title', 'FOUND'), mk('canonical', 'NOT_FOUND')]);
check(gaps.length === 2 && gaps[0] === 'No WhatsApp link found on the home page.' && gaps[1] === 'No appointment booking tool found on the home page.', 'gaps come only from "not found" checks that matter', gaps);
check(STATUS_TEXT.NOT_FOUND === 'Not found on the home page' && STATUS_TEXT.UNKNOWN === 'Unknown' && STATUS_TEXT.FOUND === 'Found', 'status wording never claims absence');
const fileCheck = { ...mk('sitemap_xml', 'NOT_FOUND'), group: 'FILES' as const };
check(statusText(fileCheck) === 'Not found at the usual address' && statusText(mk('whatsapp', 'NOT_FOUND')) === 'Not found on the home page' && statusText(mk('sitemap_xml', 'UNKNOWN')) === 'Unknown', 'a site file is "not found at the usual address", never "on the home page"');

// ---- fetching a website (a fake fetcher: no network)
const res = (status: number, contentType: string, body = ''): SafeResponse => ({ status, contentType, body: Buffer.from(body) });
const html200 = (body: string) => res(200, 'text/html; charset=utf-8', body);
function fake(script: (url: string) => SafeResponse | Error) {
  const calls: string[] = [];
  const get = (async (u: string) => { calls.push(u); const r = script(u); if (r instanceof Error) throw r; return r; }) as typeof safeGet;
  return { calls, get };
}
const ROBOTS = 'User-agent: *\nDisallow: /admin';
const SITEMAP = '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>';
const site = (u: string) => (u.endsWith('/robots.txt') ? res(200, 'text/plain', ROBOTS) : u.endsWith('/sitemap.xml') ? res(200, 'application/xml', SITEMAP) : html200(FULL));

let f = fake(site);
let out = await runWebsiteCheck('acme.example', { get: f.get });
check(JSON.stringify(f.calls) === JSON.stringify(['https://acme.example/', 'https://acme.example/robots.txt', 'https://acme.example/sitemap.xml']), 'a run makes exactly three requests, in order', f.calls);
let ck = out.analysis.checks;
check(['reachable', 'https', 'response_time', 'page_size', 'robots_txt', 'sitemap_xml'].every(k => by(ck, k)?.status === 'FOUND'), 'basics and site files are found', ck.map(c => `${c.key}:${c.status}`));
check(by(ck, 'reachable')?.detail === 'HTTP 200' && out.analysis.httpStatus === 200 && out.analysis.websiteUrl === 'https://acme.example/' && out.analysis.fetchedUrl === 'https://acme.example/', 'the status and addresses are recorded');
check(ck.length === 14 + 6 && by(ck, 'whatsapp')?.status === 'FOUND' && out.social.some(s => s.platform === 'INSTAGRAM' && s.handle === 'acme_cakes'), 'the page checks and social links are included', ck.length);
check(ck.every(c => c.checkedAt === ck[0].checkedAt) && by(ck, 'robots_txt')?.evidenceUrl === 'https://acme.example/robots.txt', 'one time for the run; files cite their own address');

f = fake(u => (u.startsWith('https://') ? new Error('connect ECONNREFUSED') : site(u)));
out = await runWebsiteCheck('acme.example', { get: f.get });
check(JSON.stringify(f.calls) === JSON.stringify(['https://acme.example/', 'http://acme.example/', 'http://acme.example/robots.txt', 'http://acme.example/sitemap.xml']), 'https failing: http is tried once, then the files on http', f.calls);
check(by(out.analysis.checks, 'https')?.status === 'NOT_FOUND' && by(out.analysis.checks, 'https')?.detail === 'Answered on http only' && out.analysis.fetchedUrl === 'http://acme.example/', 'it says the site answers on http only');

f = fake(() => res(403, 'text/html', 'Forbidden'));
out = await runWebsiteCheck('acme.example', { get: f.get });
ck = out.analysis.checks;
check(f.calls.length === 1, 'a 403 on the home page stops the run after one request', f.calls);
check(by(ck, 'reachable')?.status === 'UNKNOWN' && by(ck, 'reachable')?.detail === 'HTTP 403' && ck.filter(c => c.status === 'NOT_FOUND').length === 0, 'a 403 gives Unknown, never "not found"', ck.map(c => `${c.key}:${c.status}`));
check(ck.length === 14 + 6 && by(ck, 'whatsapp')?.status === 'UNKNOWN' && by(ck, 'robots_txt')?.status === 'UNKNOWN', 'every check still exists, all Unknown');

f = fake(() => new Error('timed out'));
out = await runWebsiteCheck('acme.example', { get: f.get });
check(f.calls.length === 2 && by(out.analysis.checks, 'reachable')?.status === 'UNKNOWN' && by(out.analysis.checks, 'reachable')?.detail?.includes('timed out') && by(out.analysis.checks, 'https')?.status === 'UNKNOWN', 'a timeout on both schemes: Unknown with the reason', out.analysis.checks.slice(0, 2));
check(out.analysis.httpStatus === null && out.analysis.fetchedUrl === null && out.social.length === 0, 'nothing is recorded as fetched');

f = fake(() => new Error('getaddrinfo ENOTFOUND acme.example'));
out = await runWebsiteCheck('acme.example', { get: f.get });
check(by(out.analysis.checks, 'reachable')?.detail === 'Could not be reached from our server: the address was not found.' && out.analysis.checks.every(c => !/getaddrinfo|ENOTFOUND/.test(c.detail)), 'an unknown address says so in plain words, never the raw network error', out.analysis.checks.slice(0, 2));

f = fake(() => new BlockedTargetError('This address is not allowed.'));
out = await runWebsiteCheck('acme.example', { get: f.get });
check(f.calls.length === 1 && by(out.analysis.checks, 'reachable')?.detail?.includes('This address is not allowed.'), 'a redirect into an internal address ends the run, no exception', f.calls);

f = fake(u => (u.endsWith('/robots.txt') || u.endsWith('/sitemap.xml') ? res(200, 'text/html', '<html><body>Not here, but 200</body></html>') : res(200, 'application/pdf', '%PDF-1.4')));
out = await runWebsiteCheck('acme.example', { get: f.get });
check(by(out.analysis.checks, 'title')?.status === 'UNKNOWN' && by(out.analysis.checks, 'title')?.detail === 'The address did not return a web page.', 'a PDF is not a web page: content checks are Unknown');
check(by(out.analysis.checks, 'robots_txt')?.status === 'NOT_FOUND' && by(out.analysis.checks, 'sitemap_xml')?.status === 'NOT_FOUND', 'a 200 HTML page is not a robots.txt or a sitemap');

f = fake(u => (u.endsWith('/robots.txt') ? res(404, 'text/html', 'no') : u.endsWith('/sitemap.xml') ? res(500, 'text/html', 'oops') : html200(FULL)));
out = await runWebsiteCheck('acme.example', { get: f.get });
check(by(out.analysis.checks, 'robots_txt')?.status === 'NOT_FOUND' && by(out.analysis.checks, 'sitemap_xml')?.status === 'UNKNOWN', '404 is not found; a server error is unknown');

for (const bad of ['localhost', 'http://10.0.0.5', 'javascript:alert(1)', '']) {
  f = fake(site);
  let err: unknown = null;
  try { await runWebsiteCheck(bad, { get: f.get }); } catch (e) { err = e; }
  check(err instanceof AppError && err.code === 'VALIDATION_ERROR' && f.calls.length === 0, `an unsafe address is refused before any request: ${JSON.stringify(bad)}`, f.calls);
}

// ---- which website is used
const b = (scopeWebsite: string | null, researchWebsite: string | null) => ({ scopeWebsite, researchWebsite });
check(chooseWebsite('typed.example', b('scope.example', 'research.example'))?.source === 'TYPED', 'typed wins');
check(chooseWebsite('', b('scope.example', 'research.example'))?.url === 'https://scope.example/' && chooseWebsite(undefined, b('scope.example', null))?.source === 'SCOPE_PROFILE', 'then the Scope profile website');
check(chooseWebsite(null, b('not a site', 'research.example'))?.source === 'RESEARCH', 'a stored value that is not acceptable is skipped');
check(chooseWebsite(null, b(null, null)) === null && chooseWebsite('  ', b('localhost', null)) === null, 'nothing usable: null');
let typedErr: unknown = null;
try { chooseWebsite('localhost', b('scope.example', null)); } catch (e) { typedErr = e; }
check(typedErr instanceof AppError && typedErr.code === 'VALIDATION_ERROR', 'a typed address that is not acceptable is refused, not replaced');

// ---- merging social links, the request schema and the service wiring
const sl = (platform: DpSocial['platform'], handle: string, source: DpSocial['source']): DpSocial => ({ platform, handle, url: `https://${platform.toLowerCase()}.com/${handle}`, source, sourceUrl: PAGE });
const merged = mergeSocial([sl('INSTAGRAM', 'Acme', 'WEBSITE')], [sl('INSTAGRAM', 'acme', 'RESEARCH'), sl('FACEBOOK', 'acme', 'RESEARCH')]);
check(merged.length === 2 && merged[0].source === 'WEBSITE' && merged[1].platform === 'FACEBOOK', 'merged links: website first, the same profile once (handle case ignored)', merged);
check(mergeSocial(Array.from({ length: 20 }, (_, i) => sl('X', `h${i}`, 'WEBSITE')), []).length === 12, 'merged links are capped at 12');
check(baDigitalProfileSchema.safeParse({}).success && baDigitalProfileSchema.safeParse({ website: 'example.com' }).success, 'the request may be empty or carry a website');
check(!baDigitalProfileSchema.safeParse({ website: 5 }).success && !baDigitalProfileSchema.safeParse({ other: 1 }).success && !baDigitalProfileSchema.safeParse({ website: 'a'.repeat(301) }).success, 'a non-text website, an unknown key and a 301-character website are refused');

const CID = '11111111-1111-4111-8111-111111111111';
function service(begin: Partial<DigitalProfileBegin> = {}, script: (u: string) => SafeResponse | Error = site) {
  const recorded: { id: string; website: string | null; source: string | null; analysis: BaDigitalAnalysis; social: DpSocial[] }[] = [];
  const repo = {
    digitalProfileBegin: async () => ({ business: 'Acme', city: 'Pune', scopeWebsite: null, researchWebsite: null, researchSources: [], ...begin }),
    digitalProfileRecord: async (id: string, r: { website: string | null; source: string | null; analysis: BaDigitalAnalysis; social: DpSocial[] }) => {
      recorded.push({ id, ...r });
      return { id: 'r1', contactId: id, websiteUrl: r.website, websiteSource: r.source, analysis: r.analysis, social: r.social, createdAt: NOW };
    },
    digitalProfileLatest: async () => null
  } as unknown as BusinessAssociateRepository;
  const g = fake(script);
  return { svc: new BusinessAssociateService(repo, {} as StorageRepository, {}, { get: g.get }), recorded, calls: g.calls };
}
let s = service({ scopeWebsite: 'scope.example', researchSources: [{ url: 'https://www.facebook.com/acmecakes/', title: 'Acme' }] });
let stored = await s.svc.runDigitalProfile(CID, { website: 'acme.example' });
check(s.recorded.length === 1 && s.recorded[0].source === 'TYPED' && s.recorded[0].website === 'https://acme.example/' && s.calls[0] === 'https://acme.example/', 'the typed website is used, and recorded with its source');
check(stored.analysis.checks.length === 20 && s.recorded[0].social[0].platform === 'INSTAGRAM' && s.recorded[0].social.some(x => x.platform === 'FACEBOOK' && x.source === 'RESEARCH'), 'the stored run has the checks and the website and research social links');
s = service({ scopeWebsite: 'scope.example' });
await s.svc.runDigitalProfile(CID, {});
check(s.recorded[0].source === 'SCOPE_PROFILE' && s.calls[0] === 'https://scope.example/', 'without a typed website the Scope profile website is used');
s = service({ researchSources: [{ url: 'https://www.instagram.com/acme_cakes/' }] });
stored = await s.svc.runDigitalProfile(CID, undefined);
check(s.calls.length === 0 && s.recorded[0].website === null && s.recorded[0].source === null && stored.analysis.websiteUrl === null && stored.analysis.checks.length === 0 && s.recorded[0].social.length === 1,
  'no website known: nothing is fetched, a "no verified website" run is stored with the research social links');
let svcErr: unknown = null;
try { await service().svc.runDigitalProfile(CID, { website: 'localhost' }); } catch (e) { svcErr = e; }
check(svcErr instanceof AppError && svcErr.code === 'VALIDATION_ERROR', 'a typed unsafe address is refused by the service');
svcErr = null;
try { await service().svc.runDigitalProfile('not-a-uuid', {}); } catch (e) { svcErr = e; }
check(svcErr instanceof AppError && svcErr.code === 'VALIDATION_ERROR', 'a contact id that is not an identifier is refused');
check((await service().svc.digitalProfile(CID)) === null, 'reading a client never checked gives null');

console.log(`\n${passed} digital profile checks passed`);
