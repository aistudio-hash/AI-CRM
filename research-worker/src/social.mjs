// Social and review readers. They read only what a logged-out visitor is served, never log in, never click through a wall, and never turn "could not read it" into "the client has none".
import { withGuardedPage } from './page.mjs';

const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const RESERVED = new Set(['p', 'reel', 'reels', 'explore', 'accounts', 'stories', 'tv', 'direct', 'about', 'legal', 'developer', 'directory', 'web', 'tags', 'locations', 'share']);

const parse = u => { try { return new URL(u); } catch { return null; } };
const instagramHandle = url => {
  const u = parse(url);
  if (!u || !/^(www\.)?instagram\.com$/i.test(u.hostname)) return null;
  const segs = u.pathname.split('/').filter(Boolean);
  if (segs.length !== 1) return null;
  const h = decodeURIComponent(segs[0]);
  return HANDLE.test(h) && !RESERVED.has(h.toLowerCase()) ? h : null;
};
const isGoogleListing = url => {
  const u = parse(url);
  if (!u) return false;
  const host = u.hostname.toLowerCase(), path = u.pathname;
  return (/^(www\.)?google\.[a-z.]+$/.test(host) && path.startsWith('/maps')) || /^maps\.google\.[a-z.]+$/.test(host) || host === 'g.page' || host === 'maps.app.goo.gl'
    || (host === 'goo.gl' && path.startsWith('/maps')) || (host === 'search.google.com' && path.startsWith('/local'));
};

/** From the links on the client's website: the first Instagram profile handle and the first Google listing link. */
export function socialLinks(links) {
  let handle = null, google = null;
  for (const l of links) {
    handle ??= instagramHandle(l);
    if (!google && isGoogleListing(l)) google = l;
  }
  return { instagramHandle: handle, googleLink: google };
}

/** A rating the page states about itself in its structured data (schema.org aggregateRating): { value, count } or null. Not a rating confirmed by Google. */
export function ratingFromJsonLd(texts) {
  const find = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (Array.isArray(node)) { for (const n of node) { const r = find(n, depth + 1); if (r) return r; } return null; }
    const a = node.aggregateRating;
    if (a && typeof a === 'object') {
      const value = Number(a.ratingValue);
      if (Number.isFinite(value) && value > 0 && value <= 5) {
        const c = Number(a.reviewCount ?? a.ratingCount);
        return { value, count: Number.isInteger(c) && c >= 0 ? c : null };
      }
    }
    for (const v of Object.values(node)) { const r = find(v, depth + 1); if (r) return r; }
    return null;
  };
  for (const t of texts) { try { const r = find(JSON.parse(t), 0); if (r) return r; } catch { /* not JSON: skip */ } }
  return null;
}

/** The Google listing and rating as far as the client's OWN website shows them. Nothing is searched, so "nothing found" is "to confirm", never a gap. */
export function googleFromWebsite({ loaded, link, rating, url, now }) {
  const checkedAt = now();
  if (!loaded) {
    const detail = 'The website could not be read, so a Google listing was not looked for. Confirm with the client.';
    return { finding: { key: 'google_listing', state: 'REQUIRES_CONFIRMATION', evidenceUrl: null, detail, checkedAt }, reviews: { state: 'REQUIRES_CONFIRMATION', origin: 'website', rating: null, count: null, evidenceUrl: null, detail, checkedAt } };
  }
  const finding = link
    ? { key: 'google_listing', state: 'VERIFIED_PRESENT', evidenceUrl: link, detail: "The client's website links to a Google listing. The listing itself was not opened.", checkedAt }
    : { key: 'google_listing', state: 'REQUIRES_CONFIRMATION', evidenceUrl: null, detail: 'No Google listing link was found on the website. Ask the client whether they have a listing.', checkedAt };
  const reviews = rating
    ? { state: 'VERIFIED_PRESENT', origin: 'website', rating: rating.value, count: rating.count, evidenceUrl: url,
        detail: `Stated on the client's website: ${rating.value} out of 5${rating.count !== null ? ` from ${rating.count} reviews` : ''}. Not checked on Google.`, checkedAt }
    : { state: 'REQUIRES_CONFIRMATION', origin: 'website', rating: null, count: null, evidenceUrl: null, detail: 'The website shows no rating. Confirm the Google rating and review count with the client.', checkedAt };
  return { finding, reviews };
}

const COUNT = '([\\d.,]+\\s?[KMB]?)';
const OG = new RegExp(`^\\s*${COUNT}\\s+followers?,\\s*${COUNT}\\s+following,\\s*${COUNT}\\s+posts?`, 'i');

/** What an Instagram profile page shows a logged-out visitor: the counts, "not available", or a login / rate-limit wall. */
export function parseInstagramProfile({ og, title, text }) {
  const m = OG.exec(og ?? '');
  if (m) return { kind: 'profile', followers: m[1].trim(), following: m[2].trim(), posts: m[3].trim() };
  if (/page not found|isn.t available/i.test(`${title ?? ''} ${text ?? ''}`)) return { kind: 'notfound' };
  return { kind: 'restricted' };
}

/** readInstagram(browser, handle, { guard, now, navTimeoutMs, origin }) -> one `instagram` finding. One page, no login, no clicking. */
export async function readInstagram(browser, handle, { guard, now = () => new Date().toISOString(), navTimeoutMs = 25_000, origin = 'https://www.instagram.com' }) {
  const make = (state, detail, evidenceUrl = null) => ({ key: 'instagram', state, evidenceUrl, detail, checkedAt: now() });
  if (!HANDLE.test(handle ?? '')) return make('UNABLE_TO_VERIFY', 'The Instagram handle on the website is not valid.');
  const url = `${origin}/${handle}/`;
  const out = await withGuardedPage(browser, url, { guard, navTimeoutMs, settleMs: 2000 }, async ({ page, status }) => {
    const seen = await page.evaluate(() => ({ og: document.querySelector('meta[property="og:description"]')?.content ?? null, title: document.title, text: (document.body?.innerText ?? '').slice(0, 3000) }));
    const r = parseInstagramProfile(seen);
    if (r.kind === 'profile') return make('VERIFIED_PRESENT', `Public profile @${handle}: ${r.followers} followers, ${r.posts} posts (as shown to a visitor who is not logged in).`, url);
    // Only a real 404 says the link is broken. A 200 "profile isn't available" is also what Instagram serves to automated visitors, so it proves nothing about the profile.
    if (r.kind === 'notfound') return status === 404 ? make('UNABLE_TO_VERIFY', 'The Instagram link on the website does not open a profile.', url)
      : make('ACCESS_RESTRICTED', "Instagram said this profile isn't available to the automated check. That can mean the link is broken or that Instagram blocks automated visitors. Open the link by hand to confirm.", url);
    return status >= 500 ? make('UNABLE_TO_VERIFY', 'Instagram did not answer.', url) : make('ACCESS_RESTRICTED', 'Instagram asks for a login before it shows this profile.', url);
  });
  return out.failed ? make('UNABLE_TO_VERIFY', out.failed, url) : out;
}
