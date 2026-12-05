import { assertPublicUrl, BlockedTargetError, safeGet, type SafeResponse } from '../net/safeFetch.js';
import { AppError } from '../http/errors.js';
import type { BaDigitalAnalysis, DpCheck, DpGroup, DpPlatform, DpSocial, DpStatus } from '../../shared/contracts.js';

/**
 * Digital Profile of a client (docs/superpowers/specs/2026-12-03-ba-digital-profile-design.md): what the client's website shows, read from
 * the page's own HTML, and the social profiles it links to. No AI, no paid service. Every finding is FOUND, NOT_FOUND ("not found on the home
 * page", never "does not have") or UNKNOWN, and carries the address it came from and the time it was checked.
 *
 * shortcut: signal patterns over a single linear tag scan, not an HTML parser; upgrade to a parser if a check needs the DOM tree.
 * The scan never searches past a bounded tag length and never rescans, so hostile pages (millions of unclosed tags) stay linear.
 */

const MAX_TAG = 2000;
const MAX_SOCIAL = 12;
const clip = (s: string, n = 200) => s.slice(0, n * 4).replace(/\s+/g, ' ').trim().slice(0, n);

// ---- the website address ---------------------------------------------------------------------------------------------------------------

/** "Example.COM/shop" -> "https://example.com/shop"; null for anything that is not a public http(s) address (internal, credentials, odd ports...). */
export function normaliseWebsite(input: string): string | null {
  const s = (input ?? '').trim();
  if (!s) return null;
  if (/^(javascript|data|mailto|tel|file|vbscript|blob):/i.test(s)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s)) return null;
  try {
    const url = assertPublicUrl(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return url.hostname.includes('.') ? url.toString() : null;
  } catch {
    return null;
  }
}

// ---- a single linear scan of the HTML ---------------------------------------------------------------------------------------------------

interface Tag { name: string; attrs: string; start: number; end: number; closing: boolean; body?: string }

const ATTR: Record<string, RegExp> = {};
function attr(attrs: string, name: string): string | null {
  const re = (ATTR[name] ??= new RegExp(`(?:^|[\\s"'])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

const RAW_END: Record<string, RegExp> = { script: /<\/script/gi, style: /<\/style/gi };

/** Calls onTag for every tag (script and style tags carry their body, comments are skipped) and onText for the text between tags. */
function scan(html: string, onTag: (t: Tag) => void, onText?: (from: number, to: number) => void): void {
  const n = html.length;
  let i = 0;
  let gt = -2;
  let textFrom = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const e = html.indexOf('-->', lt + 4);
      if (e === -1) break;
      if (onText && lt > textFrom) onText(textFrom, lt);
      i = textFrom = e + 3;
      continue;
    }
    if (gt < lt) {
      gt = html.indexOf('>', lt);
      if (gt === -1) break;
    }
    if (gt - lt > MAX_TAG) { i = lt + 1; continue; }
    const m = /^(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*)$/.exec(html.slice(lt + 1, gt));
    if (!m) { i = lt + 1; continue; }
    if (onText && lt > textFrom) onText(textFrom, lt);
    const tag: Tag = { name: m[2].toLowerCase(), attrs: m[3], start: lt, end: gt + 1, closing: m[1] === '/' };
    if (!tag.closing && RAW_END[tag.name]) {
      const re = RAW_END[tag.name];
      re.lastIndex = gt + 1;
      const e = re.exec(html);
      tag.body = html.slice(gt + 1, e ? e.index : n);
      onTag(tag);
      if (!e) break;
      const close = html.indexOf('>', e.index);
      if (close === -1) break;
      i = textFrom = close + 1;
      gt = -2;
      continue;
    }
    onTag(tag);
    i = textFrom = gt + 1;
  }
}

// ---- what a page shows ------------------------------------------------------------------------------------------------------------------

const VENDORS: Record<'chat_widget' | 'booking' | 'online_shop' | 'analytics', [string, string[]][]> = {
  chat_widget: [['Tawk.to', ['tawk.to']], ['Tidio', ['tidio.co', 'tidiochat']], ['Crisp', ['client.crisp.chat']], ['Intercom', ['widget.intercom.io', 'intercomcdn']],
    ['Drift', ['js.driftt.com']], ['HubSpot', ['hs-scripts.com', 'usemessages.com']], ['Zendesk', ['static.zdassets.com', 'zopim']], ['LiveChat', ['livechatinc.com']]],
  booking: [['Calendly', ['calendly.com']], ['Setmore', ['setmore.com']], ['Acuity', ['acuityscheduling.com']], ['Booksy', ['booksy.com']]],
  online_shop: [['Shopify', ['cdn.shopify.com', 'myshopify.com']], ['WooCommerce', ['woocommerce']], ['Razorpay', ['checkout.razorpay.com', 'razorpay.com/']],
    ['Stripe', ['js.stripe.com']], ['PayPal', ['paypal.com/sdk', 'paypalobjects.com']], ['PayU', ['payu.in', 'payumoney']], ['Cashfree', ['cashfree.com']]],
  analytics: [['Google Tag Manager', ['googletagmanager.com']], ['Google Analytics', ['google-analytics.com', 'gtag/js']], ['Meta Pixel', ['fbevents.js']]]
};

const DEFS: [string, DpGroup, string][] = [
  ['title', 'CONTENT', 'Page title'], ['meta_description', 'CONTENT', 'Meta description'], ['canonical', 'CONTENT', 'Canonical link'],
  ['open_graph', 'CONTENT', 'Open Graph (share preview) tags'], ['structured_data', 'CONTENT', 'Structured data (JSON-LD)'],
  ['viewport', 'MOBILE', 'Mobile viewport tag'],
  ['contact_form', 'CONTACT', 'Contact form'], ['whatsapp', 'CONTACT', 'WhatsApp link'], ['phone_link', 'CONTACT', 'Phone link'], ['email_link', 'CONTACT', 'E-mail link'],
  ['chat_widget', 'TOOLS', 'Chat widget'], ['booking', 'TOOLS', 'Appointment booking'], ['online_shop', 'TOOLS', 'Online shop or payments'], ['analytics', 'TOOLS', 'Analytics or ad pixel']
];

function ldTypes(body: string): string | null {
  if (body.length > 100_000) return null;
  try {
    const out = new Set<string>();
    const walk = (v: unknown, depth: number) => {
      if (!v || typeof v !== 'object' || depth > 3) return;
      if (Array.isArray(v)) { v.slice(0, 50).forEach(x => walk(x, depth + 1)); return; }
      const o = v as Record<string, unknown>;
      const t = o['@type'];
      for (const x of Array.isArray(t) ? t : [t]) if (typeof x === 'string') out.add(x);
      if (o['@graph']) walk(o['@graph'], depth + 1);
    };
    walk(JSON.parse(body), 0);
    return [...out].slice(0, 8).join(', ') || 'Present';
  } catch {
    return 'Present (could not be read)';
  }
}

/** The CONTENT, MOBILE, CONTACT and TOOLS checks of a page's HTML. A signal that is missing is NOT_FOUND, or UNKNOWN when the page builds itself with JavaScript. */
export function analyzeHtml(html: string, pageUrl: string, checkedAt: string): { checks: DpCheck[]; jsRendered: boolean } {
  const hit = new Map<string, string | null>();
  const found = (key: string, detail: string | null = null) => { if (!hit.has(key)) hit.set(key, detail); };
  let titleFrom = -1;
  let inTitle = false;
  let hasScript = false;
  let text = 0;
  let inForm = false;
  let formOk = false;
  scan(
    html,
    t => {
      if (t.name === 'title') {
        if (!t.closing && titleFrom < 0) { titleFrom = t.end; inTitle = true; }
        else if (t.closing && inTitle) { inTitle = false; const s = clip(html.slice(titleFrom, t.start)); if (s) found('title', s); }
      } else if (t.name === 'meta' && !t.closing) {
        const name = (attr(t.attrs, 'name') ?? '').toLowerCase();
        const prop = (attr(t.attrs, 'property') ?? '').toLowerCase();
        const content = attr(t.attrs, 'content') ?? '';
        if (name === 'description' && content.trim()) found('meta_description', clip(content, 400));
        if (name === 'viewport') found('viewport', clip(content));
        if (prop.startsWith('og:')) found('open_graph', prop);
      } else if (t.name === 'link' && !t.closing) {
        if ((attr(t.attrs, 'rel') ?? '').toLowerCase().split(/\s+/).includes('canonical')) found('canonical', clip(attr(t.attrs, 'href') ?? ''));
      } else if (t.name === 'script' && !t.closing) {
        hasScript = true;
        if ((attr(t.attrs, 'type') ?? '').toLowerCase().includes('ld+json')) found('structured_data', ldTypes(t.body ?? ''));
      } else if (t.name === 'form') {
        if (!t.closing) { inForm = true; formOk = false; }
        else { if (inForm && formOk) found('contact_form', 'A form with contact fields'); inForm = false; }
      } else if (t.name === 'textarea' && inForm) {
        formOk = true;
      } else if (t.name === 'input' && inForm) {
        if (/^(email|tel)$/i.test(attr(t.attrs, 'type') ?? '') || /mail|phone|mobile|message|contact/i.test(attr(t.attrs, 'name') ?? '')) formOk = true;
      } else if (t.name === 'a' && !t.closing) {
        const h = (attr(t.attrs, 'href') ?? '').trim();
        if (/^https?:\/\/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|chat\.whatsapp\.com)\b/i.test(h) || /^whatsapp:/i.test(h)) found('whatsapp', clip(h));
        else if (/^tel:/i.test(h)) found('phone_link', clip(h.slice(4)));
        else if (/^mailto:/i.test(h)) found('email_link', clip(h.slice(7).split('?')[0]));
      }
    },
    (a, b) => { if (!inTitle && text < 200) text += html.slice(a, Math.min(b, a + 400)).trim().length; }
  );
  if (inForm && formOk) found('contact_form', 'A form with contact fields');
  const lower = html.toLowerCase();
  for (const key of Object.keys(VENDORS) as (keyof typeof VENDORS)[]) {
    const names = VENDORS[key].filter(([, sigs]) => sigs.some(s => lower.includes(s))).map(([name]) => name);
    if (names.length) found(key, names.join(', '));
  }
  const jsRendered = text < 200 && hasScript;
  const checks = DEFS.map(([key, group, label]): DpCheck => {
    const isFound = hit.has(key);
    const status: DpStatus = isFound ? 'FOUND' : jsRendered ? 'UNKNOWN' : 'NOT_FOUND';
    const detail = isFound ? hit.get(key) ?? null : jsRendered ? 'This page builds itself with JavaScript, so this cannot be read from its source.' : null;
    return { key, group, label, status, detail, evidenceUrl: pageUrl, checkedAt };
  });
  return { checks, jsRendered };
}

// ---- social profiles --------------------------------------------------------------------------------------------------------------------

const SOCIAL_HOSTS: Record<string, DpPlatform> = {
  'instagram.com': 'INSTAGRAM', 'facebook.com': 'FACEBOOK', 'fb.com': 'FACEBOOK', 'linkedin.com': 'LINKEDIN', 'youtube.com': 'YOUTUBE',
  'x.com': 'X', 'twitter.com': 'X', 'pinterest.com': 'PINTEREST'
};
const NOT_A_PROFILE: Record<'INSTAGRAM' | 'FACEBOOK' | 'X' | 'PINTEREST', Set<string>> = {
  INSTAGRAM: new Set(['p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'tv', 'direct', 'about', 'legal']),
  FACEBOOK: new Set(['sharer', 'sharer.php', 'share', 'share.php', 'dialog', 'plugins', 'tr', 'login', 'policies', 'help', 'events', 'watch', 'marketplace', 'hashtag', 'profile.php', 'groups']),
  X: new Set(['intent', 'share', 'home', 'i', 'search', 'hashtag', 'login', 'explore', 'settings']),
  PINTEREST: new Set(['pin', 'ideas', 'search', 'login', 'pin.it'])
};

function classifySocial(href: string, base: string): { platform: DpPlatform; handle: string; url: string } | null {
  let u: URL;
  try { u = new URL(href.trim(), base); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
  const platform = SOCIAL_HOSTS[host];
  if (!platform) return null;
  const seg = u.pathname.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
  let handle: string | undefined;
  if (platform === 'LINKEDIN') handle = ['company', 'in', 'school'].includes((seg[0] ?? '').toLowerCase()) ? seg[1] : undefined;
  else if (platform === 'YOUTUBE') handle = (seg[0] ?? '').startsWith('@') ? seg[0] : ['channel', 'c', 'user'].includes((seg[0] ?? '').toLowerCase()) ? seg[1] : undefined;
  else if (platform === 'FACEBOOK' && (seg[0] ?? '').toLowerCase() === 'pages') handle = seg[1];
  else if (seg[0] && !NOT_A_PROFILE[platform].has(seg[0].toLowerCase())) handle = seg[0];
  if (!handle) return null;
  const h = handle.slice(0, 100);
  return { platform, handle: h, url: `https://${u.hostname}${u.pathname}` };
}

/** The profiles the page links to (anchors only), one per platform and handle; share buttons and post links are not profiles. */
export function findSocialLinks(html: string, pageUrl: string): DpSocial[] {
  const out: DpSocial[] = [];
  const seen = new Set<string>();
  scan(html, t => {
    if (t.name !== 'a' || t.closing || out.length >= MAX_SOCIAL) return;
    const href = attr(t.attrs, 'href');
    if (!href) return;
    const s = classifySocial(href, pageUrl);
    if (!s) return;
    const key = `${s.platform}|${s.handle.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ platform: s.platform, handle: s.handle, url: s.url, source: 'WEBSITE', sourceUrl: pageUrl });
  });
  return out;
}

/** Social profiles among the sources of a web research (their own address is the source). */
export function socialFromSources(sources: { url: string; title?: string }[]): DpSocial[] {
  const out: DpSocial[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    const s = classifySocial(src.url, src.url);
    if (!s) continue;
    const key = `${s.platform}|${s.handle.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ platform: s.platform, handle: s.handle, url: s.url, source: 'RESEARCH', sourceUrl: src.url });
    if (out.length >= MAX_SOCIAL) break;
  }
  return out;
}

// ---- fetching a website -----------------------------------------------------------------------------------------------------------------

const BAD_ADDRESS = 'Enter a public website address, for example https://example.com.';

export interface WebsiteCheckOptions {
  /** the fetcher; defaults to safeGet (public addresses only, every redirect re-checked, 10 s, 2 MB) */
  get?: typeof safeGet;
  now?: () => number;
}

// plain words for the usual network failures; anything else keeps its (clipped) message. shortcut: a few codes, add more when a new one shows up.
const NETWORK_WORDS: [RegExp, string][] = [
  [/ENOTFOUND|EAI_AGAIN/i, 'the address was not found.'],
  [/ECONNREFUSED/i, 'the server refused the connection.'],
  [/ECONNRESET|socket hang up/i, 'the connection was closed.'],
  [/cert|ssl|tls/i, 'its security certificate could not be verified.']
];
const reason = (e: unknown) => {
  if (e instanceof BlockedTargetError) return e.message;
  if (!(e instanceof Error) || !e.message) return 'no answer';
  return NETWORK_WORDS.find(([re]) => re.test(e.message))?.[1] ?? clip(e.message, 120);
};
const isHtml = (r: SafeResponse) => /html/i.test(r.contentType);
const ok2xx = (r: SafeResponse) => r.status >= 200 && r.status < 300;

/**
 * Reads the client's home page, robots.txt and sitemap.xml (three requests at most, one after another) and returns the checks and the social
 * links found. Network, status and content problems become UNKNOWN results; only an unacceptable address throws (before any request).
 */
export async function runWebsiteCheck(website: string, opts: WebsiteCheckOptions = {}): Promise<{ analysis: BaDigitalAnalysis; social: DpSocial[] }> {
  const given = normaliseWebsite(website);
  if (!given) throw new AppError('VALIDATION_ERROR', BAD_ADDRESS);
  const get = opts.get ?? ((u: string) => safeGet(u, { timeoutMs: 10_000, maxBytes: 2_000_000 }));
  const now = opts.now ?? Date.now;
  const checkedAt = new Date().toISOString();
  const mk = (key: string, group: DpGroup, label: string, status: DpStatus, detail: string | null, evidenceUrl: string | null): DpCheck => ({ key, group, label, status, detail, evidenceUrl, checkedAt });
  const attempt = async (u: string): Promise<{ res?: SafeResponse; error?: unknown; ms: number }> => {
    const t = now();
    try { return { res: await get(u), ms: now() - t }; } catch (error) { return { error, ms: now() - t }; }
  };

  const httpsUrl = new URL(given); httpsUrl.protocol = 'https:';
  const httpUrl = new URL(given); httpUrl.protocol = 'http:';
  let page = await attempt(httpsUrl.toString());
  let used = httpsUrl.toString();
  let httpsCheck: DpCheck;
  if (page.res) {
    httpsCheck = mk('https', 'BASICS', 'Works over HTTPS', 'FOUND', 'Answered over HTTPS', used);
  } else if (page.error instanceof BlockedTargetError) {
    httpsCheck = mk('https', 'BASICS', 'Works over HTTPS', 'UNKNOWN', reason(page.error), used);
  } else {
    const second = await attempt(httpUrl.toString());
    if (second.res) {
      httpsCheck = mk('https', 'BASICS', 'Works over HTTPS', 'NOT_FOUND', 'Answered on http only', httpUrl.toString());
      page = second;
      used = httpUrl.toString();
    } else {
      httpsCheck = mk('https', 'BASICS', 'Works over HTTPS', 'UNKNOWN', `Could not be reached: ${reason(page.error)}`, used);
    }
  }

  const r = page.res;
  const reachable = r
    ? mk('reachable', 'BASICS', 'Site reachable', r.status < 400 ? 'FOUND' : 'UNKNOWN', `HTTP ${r.status}`, used)
    : mk('reachable', 'BASICS', 'Site reachable', 'UNKNOWN', `Could not be reached from our server: ${reason(page.error)}`, used);
  const timing = r ? mk('response_time', 'BASICS', 'Response time', 'FOUND', `${page.ms} ms`, used) : mk('response_time', 'BASICS', 'Response time', 'UNKNOWN', 'Not measured', used);
  const size = r ? mk('page_size', 'BASICS', 'Page size', 'FOUND', `${Math.max(1, Math.round(r.body.length / 1024))} KB`, used) : mk('page_size', 'BASICS', 'Page size', 'UNKNOWN', 'Not measured', used);

  let content: DpCheck[];
  let social: DpSocial[] = [];
  let jsRendered = false;
  if (r && ok2xx(r) && isHtml(r)) {
    const html = r.body.toString('utf8');
    const a = analyzeHtml(html, used, checkedAt);
    content = a.checks;
    jsRendered = a.jsRendered;
    social = findSocialLinks(html, used);
  } else {
    const why = r ? (ok2xx(r) ? 'The address did not return a web page.' : `HTTP ${r.status}`) : `Could not be reached: ${reason(page.error)}`;
    content = analyzeHtml('', used, checkedAt).checks.map(c => ({ ...c, status: 'UNKNOWN' as const, detail: why }));
  }

  const files: DpCheck[] = [];
  const loaded = !!r && ok2xx(r);
  const origin = new URL(used).origin;
  for (const [key, path, label, looksRight] of [
    ['robots_txt', '/robots.txt', 'robots.txt', (t: string) => /user-agent/i.test(t)],
    ['sitemap_xml', '/sitemap.xml', 'sitemap.xml', (t: string) => /<urlset|<sitemapindex/i.test(t)]
  ] as [string, string, string, (t: string) => boolean][]) {
    if (!loaded) { files.push(mk(key, 'FILES', label, 'UNKNOWN', 'Not checked: the home page did not load.', `${origin}${path}`)); continue; }
    const f = await attempt(`${origin}${path}`);
    const url = `${origin}${path}`;
    if (!f.res) files.push(mk(key, 'FILES', label, 'UNKNOWN', reason(f.error), url));
    else if (ok2xx(f.res)) files.push(!isHtml(f.res) && looksRight(f.res.body.toString('utf8')) ? mk(key, 'FILES', label, 'FOUND', 'Found', url) : mk(key, 'FILES', label, 'NOT_FOUND', null, url));
    else if (f.res.status === 404 || f.res.status === 410) files.push(mk(key, 'FILES', label, 'NOT_FOUND', null, url));
    else files.push(mk(key, 'FILES', label, 'UNKNOWN', `HTTP ${f.res.status}`, url));
  }

  return {
    analysis: { websiteUrl: given, fetchedUrl: r ? used : null, httpStatus: r?.status ?? null, jsRendered, checks: [reachable, httpsCheck, timing, size, ...content, ...files] },
    social
  };
}

/** The website to check: what the Business Associate typed, else the Scope profile's, else a verified research suggestion. */
export function chooseWebsite(
  typed: string | null | undefined,
  begin: { scopeWebsite?: string | null; researchWebsite?: string | null }
): { url: string; source: 'TYPED' | 'SCOPE_PROFILE' | 'RESEARCH' } | null {
  if (typed && typed.trim()) {
    const url = normaliseWebsite(typed);
    if (!url) throw new AppError('VALIDATION_ERROR', BAD_ADDRESS);
    return { url, source: 'TYPED' };
  }
  for (const [value, source] of [[begin.scopeWebsite, 'SCOPE_PROFILE'], [begin.researchWebsite, 'RESEARCH']] as const) {
    const url = value ? normaliseWebsite(value) : null;
    if (url) return { url, source };
  }
  return null;
}

/** The website's links first, then the research ones; one profile once (handle case ignored); at most 12. */
export function mergeSocial(fromWebsite: DpSocial[], fromResearch: DpSocial[]): DpSocial[] {
  const seen = new Set<string>();
  const out: DpSocial[] = [];
  for (const s of [...fromWebsite, ...fromResearch]) {
    const key = `${s.platform}|${(s.handle ?? s.url).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= MAX_SOCIAL) break;
  }
  return out;
}
