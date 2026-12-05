// Opens one website and returns what it shows. Every request the page makes, including redirects, goes through `guard` first (see page.mjs);
// anything that cannot be loaded is "UNABLE_TO_VERIFY" (never "not detected"); the browser context is always closed.
import { pageFacts, probePage } from './probe.mjs';
import { withGuardedPage } from './page.mjs';

/** analyzeSiteFull(browser, url, { guard, now, navTimeoutMs }) -> { findings, links, rating, about }: the findings (the ResearchFinding shape), the page's absolute links, the page's own words about itself, and a rating the page states about itself. */
export async function analyzeSiteFull(browser, url, { guard, now = () => new Date().toISOString(), navTimeoutMs = 25_000 }) {
  const unable = (detail, evidenceUrl = url) => ({ findings: [{ key: 'website', state: 'UNABLE_TO_VERIFY', evidenceUrl, detail, checkedAt: now() }], links: [], rating: null, about: '' });
  const out = await withGuardedPage(browser, url, { guard, navTimeoutMs }, async ({ page, status, finalUrl }) => {
    if (status >= 400) return unable(`HTTP ${status}`, finalUrl);
    const facts = await pageFacts(page);
    return {
      findings: [{ key: 'website', state: 'VERIFIED_PRESENT', evidenceUrl: finalUrl, detail: `Loaded: ${(await page.title()).slice(0, 120) || 'no title'}`, checkedAt: now() }, ...await probePage(page, { url: finalUrl, now })],
      links: facts.links, rating: facts.rating, about: facts.about, finalUrl
    };
  });
  return out.failed ? unable(out.failed) : out;
}

/** analyzeSite(browser, url, opts) -> the findings only. */
export async function analyzeSite(browser, url, opts) { return (await analyzeSiteFull(browser, url, opts)).findings; }
