// Reads one Google Maps search page as a logged-out visitor would see it, to find the client's listing and its star rating.
// One page per client: no clicking, no scrolling, no login. A consent page or a CAPTCHA is reported as "Access restricted" and is never answered or worked around.
// What Google shows can be a different business with a similar name, so a listing counts only when the client's distinctive name words are all in its name.
import { withGuardedPage } from './page.mjs';

const GENERIC = new Set(['the', 'and', 'dental', 'dentist', 'clinic', 'care', 'centre', 'center', 'hospital', 'services', 'service', 'private', 'limited', 'pvt', 'ltd', 'multispeciality', 'multispecialty']);
const words = s => String(s ?? '').toLowerCase().replace(/\[[^\]]*\]/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);

/** The words of the client's name that tell it apart: no test tag, generic business words, short words or the city. */
export function ownNameTokens(business, city) {
  const cityWords = new Set(words(city));
  return words(business).filter(w => w.length >= 3 && !GENERIC.has(w) && !cityWords.has(w));
}

/** Which of the listings Google showed is this client? { kind: 'one' | 'several' | 'none' | 'unknown', candidate? } */
export function matchListing(business, city, candidates) {
  const tokens = ownNameTokens(business, city);
  if (!tokens.length) return { kind: 'unknown' };
  const hit = candidates.filter(c => { const n = words(c.name).join(' '); return tokens.every(t => n.includes(t)); });
  return hit.length === 1 ? { kind: 'one', candidate: hit[0] } : hit.length > 1 ? { kind: 'several' } : { kind: 'none' };
}

const STARS = /^(\d(?:\.\d)?)\s*stars?/i;
const ratingOf = label => { const m = STARS.exec(label ?? ''); return m ? Number(m[1]) : null; };

/** readGoogleListing(browser, { business, city }, { guard, now, navTimeoutMs, settleMs, origin }) -> { finding (google_listing), reviews } */
export async function readGoogleListing(browser, { business, city }, { guard, now = () => new Date().toISOString(), navTimeoutMs = 30_000, settleMs = 5000, waitMs = 8000, origin = 'https://www.google.com' }) {
  const out = (state, detail, evidenceUrl = null, extra = {}) => ({
    finding: { key: 'google_listing', state, evidenceUrl, detail, checkedAt: now() },
    reviews: { state: state === 'VERIFIED_PRESENT' ? 'VERIFIED_PRESENT' : state, origin: 'google', rating: null, count: null, evidenceUrl, detail: state === 'VERIFIED_PRESENT' ? null : detail, checkedAt: now(), ...extra }
  });
  const name = words(business).length ? String(business).replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!name) return out('REQUIRES_CONFIRMATION', 'The business name is missing, so Google was not searched. Confirm the listing by hand.');
  if (!String(city ?? '').trim()) return out('REQUIRES_CONFIRMATION', 'The city is missing, so a Google search would be a guess and was not made. Confirm the listing by hand.');

  const url = `${origin}/maps/search/${encodeURIComponent(`${name} ${String(city).trim()}`)}?hl=en`;
  const seen = await withGuardedPage(browser, url, { guard, navTimeoutMs, settleMs }, async ({ page, status }) => {
    // Maps draws its results after the page has loaded: wait for a listing, or for a place heading on a place address (other headings appear earlier). A consent or CAPTCHA page has neither, so this just times out and the page is read as it is.
    const ready = await page.waitForFunction(() => !!document.querySelector('div[role="feed"] a[href*="/maps/place/"]') || (/\/maps\/place\//.test(location.pathname) && !!document.querySelector('h1')?.innerText.trim()), null, { timeout: waitMs }).then(() => true, () => false);
    if (ready) await page.waitForTimeout(Math.min(1500, waitMs));   // let the star rating be drawn next to the name
    return page.evaluate(({ status }) => {
    const text = document.body?.innerText ?? '';
    const feed = [...document.querySelectorAll('div[role="feed"] a[aria-label][href*="/maps/place/"]')].slice(0, 10).map(a => {
      const card = a.closest('div[role="feed"] > div') ?? a.parentElement;
      const img = [...card.querySelectorAll('[role="img"][aria-label]')].map(e => e.getAttribute('aria-label')).find(l => /stars?/i.test(l)) ?? null;
      return { name: a.getAttribute('aria-label'), href: a.href, label: img, none: /no reviews/i.test(card.innerText) };
    });
    const h1 = document.querySelector('h1')?.innerText?.trim() || null;
    const placeLabel = h1 ? [...document.querySelectorAll('[role="img"][aria-label]')].map(e => e.getAttribute('aria-label')).find(l => /stars?/i.test(l)) ?? null : null;
    return { status, href: location.href, host: location.hostname, path: location.pathname, text: text.slice(0, 1500), feed, h1, placeLabel };
  }, { status });
  });
  if (seen.failed) return out('UNABLE_TO_VERIFY', seen.failed);

  if (/(^|\.)consent\.google\./.test(seen.host) || /\/consent/.test(seen.path) || /before you continue/i.test(seen.text))
    return out('ACCESS_RESTRICTED', 'Google showed a cookie consent page before the results. It was not answered and nothing tried to get past it. Check the listing by hand.');
  if (seen.status === 429 || /\/sorry\//.test(seen.path) || /unusual traffic|not a robot|captcha/i.test(seen.text))
    return out('ACCESS_RESTRICTED', 'Google showed an unusual-traffic (CAPTCHA) check to the automated visitor. It was not answered and nothing tried to get past it. Check the listing by hand.');

  const candidates = seen.h1 && /\/maps\/place\//.test(seen.path)
    ? [{ name: seen.h1, href: seen.href, label: seen.placeLabel, none: !seen.placeLabel && /no reviews/i.test(seen.text) }]
    : seen.feed;
  if (!candidates.length) {
    return /can't find|no results/i.test(seen.text)
      ? out('NO_VERIFIED_RESULT', 'Google Maps showed no listing carrying this business name. This does not prove the client has no listing.')
      : out('UNABLE_TO_VERIFY', 'Google Maps did not show any results to the automated visitor.');
  }
  const m = matchListing(business, city, candidates);
  if (m.kind === 'unknown') return out('REQUIRES_CONFIRMATION', 'The business name has nothing distinctive to match a Google listing on. Confirm the listing by hand.');
  if (m.kind === 'several') return out('REQUIRES_CONFIRMATION', 'More than one Google Maps listing could match this name. Confirm which one is the client\'s.');
  if (m.kind === 'none') return out('NO_VERIFIED_RESULT', 'Google Maps showed no listing carrying this business name. This does not prove the client has no listing.');
  const c = m.candidate;
  const rating = ratingOf(c.label);
  const r = out('VERIFIED_PRESENT', `Google Maps lists "${c.name}" (as shown to a visitor who is not logged in).`, c.href);
  r.reviews = { ...r.reviews, rating, count: rating === null && c.none ? 0 : null, detail: rating !== null ? `Star rating shown on the Google Maps listing "${c.name}". The review count is not shown to a logged-out visitor.` : c.none ? 'The Google Maps listing shows no reviews yet.' : 'The Google Maps listing shows no rating to a logged-out visitor.' };
  return r;
}
