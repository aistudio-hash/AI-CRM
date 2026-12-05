// Opens one address in an isolated browser context, runs `fn` on the loaded page, and always closes the context.
// Shared by the website analyser and the social readers, so they all get the same safety rules; anything that cannot be loaded comes back as
// { failed: "plain words" } and is never treated as "the thing is absent".
// In the worker the browser is registered with its egress proxy (egress.mjs): the proxy is the enforcement point for every connection (pages, redirects, subresources,
// popups, workers), the browser makes them natively, and a refusal is reported as "This address is not allowed." Without a proxy (tests only) each request and redirect hop
// is fetched here after `guard` has checked it.
import { egressOf } from './egress.mjs';
const MAX_HOPS = 5;
const NOT_ALLOWED = 'This address is not allowed.';
const REFUSAL_TEXT = { 'not-allowed': NOT_ALLOWED, 'not-found': 'The address was not found.', 'lookup-failed': 'The address could not be looked up right now.' };
/** Whatever the guard throws is a refusal; its message is what the person is shown. */
class Refused extends Error {}
const SKIP_TYPES = new Set(['image', 'media', 'font']);   // not needed to read a page: saves time and bandwidth

const plain = message => {
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/.test(message)) return 'The address was not found.';
  if (/ERR_CONNECTION_REFUSED|ECONNREFUSED/.test(message)) return 'The server refused the connection.';
  if (/ERR_CERT|ERR_SSL|certificate|self.signed|CERT_|SSL/i.test(message)) return 'Its security certificate could not be verified.';
  if (/Timeout/i.test(message)) return 'The page took too long to load.';
  return 'The page could not be loaded.';
};

/** withGuardedPage(browser, url, { guard, navTimeoutMs, settleMs }, fn) -> { failed } | fn({ page, status, finalUrl }). An HTTP error status is NOT a failure here: fn decides what it means. */
export async function withGuardedPage(browser, url, { guard, navTimeoutMs = 25_000, settleMs = 4000 }, fn) {
  const egress = egressOf(browser);
  try { if (!/^https?:$/.test(new URL(url).protocol)) return { failed: NOT_ALLOWED }; } catch { return { failed: NOT_ALLOWED }; }
  if (egress) { try { await guard(url); } catch (e) { return { failed: e.message }; } }   // the proxy would refuse it too; this only gives the reason sooner
  let blocked = null, fetchError = null, finalUrl = url;
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: false, serviceWorkers: 'block' });
  try {
    // Chromium follows redirects (and never routes the next hop) once a response is handed back, so every request is fetched here with redirects off:
    // each hop is guarded before it is fetched, and only the final response goes to the page.
    // shortcut: the page's own address stays the first one asked for (relative links resolve against it); the real final address is kept in `finalUrl`.
    if (egress) {
      // The proxy enforces the network rules; this only skips what a page does not need to be read.
      await context.route('**/*', route => (SKIP_TYPES.has(route.request().resourceType()) ? route.abort() : route.continue()));
    } else await context.route('**/*', async route => {
      const req = route.request();
      const isMain = req.isNavigationRequest() && !req.frame().parentFrame();
      if (SKIP_TYPES.has(req.resourceType())) return route.abort();
      let target = req.url(), res;
      try {
        for (let hop = 0; ; hop++) {
          try { await guard(target); } catch (e) { throw new Refused(e.message); }
          if (isMain) finalUrl = target;
          res = await route.fetch({ url: target, maxRedirects: 0, timeout: navTimeoutMs });
          const location = res.status() >= 300 && res.status() < 400 ? res.headers().location : null;
          if (!location) break;
          if (hop >= MAX_HOPS) throw new Error('The page redirected too many times.');
          target = new URL(location, target).href;
        }
      } catch (e) {
        if (e instanceof Refused || /redirected too many/.test(e.message)) { if (isMain) blocked = e.message; } else fetchError = String(e.message);
        return route.abort('failed');
      }
      return route.fulfill({ response: res });
    });
    const page = await context.newPage();
    const mark = egress ? egress.refusals.length : 0;
    const refusedNow = () => { const r = egress?.refusals.slice(mark).at(-1); return r ? REFUSAL_TEXT[r.reason] ?? NOT_ALLOWED : null; };
    let response;
    try {
      response = await page.goto(url, { timeout: navTimeoutMs, waitUntil: 'domcontentloaded' });
    } catch (e) {
      return { failed: blocked ?? (/ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY/.test(String(e.message)) ? refusedNow() : null) ?? plain(fetchError ?? String(e.message)) };
    }
    if (blocked) return { failed: blocked };
    const refusedHeader = response?.headers()['x-egress-refused'];   // the proxy's own refusal page (plain http)
    if (refusedHeader) return { failed: REFUSAL_TEXT[refusedHeader] ?? NOT_ALLOWED };
    if (!response) return { failed: 'The page did not answer.' };
    await page.waitForLoadState('load', { timeout: settleMs }).catch(() => {});   // let scripts add chat widgets and the like
    const read = () => fn({ page, status: response.status(), finalUrl: egress ? page.url() : finalUrl });   // with the proxy the browser followed any redirects itself
    try {
      return await read();
    } catch (e) {
      // A script sent the page elsewhere while it was being read (e.g. a JavaScript redirect after load): let the new page settle and read it once more.
      if (!/Execution context was destroyed|navigat/i.test(String(e?.message))) throw e;
      await page.waitForLoadState('load', { timeout: settleMs }).catch(() => {});
      return await read();
    }
  } finally {
    await context.close();
  }
}
