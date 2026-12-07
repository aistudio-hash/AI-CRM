// Web search for the client's own website and Instagram profile, through free allowances only: Tavily (1,000 credits a month) and Exa Lite
// ($10 of credit a month). Off unless TAVILY_API_KEY or EXA_API_KEY is set. The providers only list pages; which result is the client's is
// decided here by the Customer Qualification rules (the name must match), and an Instagram profile still has to load before it counts.
import { ENGINE } from './cq.mjs';
import { socialLinks } from './social.mjs';
import { tradeFromName } from './competitors.mjs';

const PROVIDERS = {
  tavily: {
    url: 'https://api.tavily.com/search',
    headers: key => ({ Authorization: `Bearer ${key}` }),
    body: (query, domains) => ({ query, max_results: 8, search_depth: 'basic', country: 'india', ...(domains ? { include_domains: domains, include_domains_mode: 'restrict' } : {}) }),
    usedUp: s => s === 432 || s === 433,   // plan or pay-as-you-go limit reached
  },
  exa: {
    url: 'https://api.exa.ai/search',
    headers: key => ({ 'x-api-key': key }),
    body: (query, domains) => ({ query, type: 'lite', numResults: 8, userLocation: 'IN', ...(domains ? { includeDomains: domains } : {}) }),
    usedUp: s => s === 402,   // out of credits or over the spending budget
  },
};

/** searchClient({ keys: { tavily, exa }, order, quota }) -> null with no key, else search(query, domains?) -> { provider, results: [{ url, title }] } | null */
export function searchClient({ keys, order = ['tavily', 'exa'], quota, fetchImpl = fetch }) {
  const names = order.filter(n => PROVIDERS[n] && keys[n]);
  if (!names.length) return null;
  return async (query, domains = null) => {
    for (const name of names) {   // the first provider with free allowance left answers; a used-up or failing one hands over to the next
      const p = PROVIDERS[name];
      if (!quota?.take(name)) continue;
      let res;
      try { res = await fetchImpl(p.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...p.headers(keys[name]) }, body: JSON.stringify(p.body(query, domains)), signal: AbortSignal.timeout(20_000) }); }
      catch { continue; }
      if (p.usedUp(res.status)) { quota.exhaust(name); continue; }
      if (res.status === 401 || res.status === 403) { quota.pause(name); continue; }
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      const results = (Array.isArray(data?.results) ? data.results : []).filter(r => typeof r?.url === 'string').map(r => ({ url: r.url, title: String(r.title ?? '').slice(0, 200), snippet: String(r.content ?? r.text ?? '').slice(0, 500), type: 'organic' }));
      return { provider: name, results };
    }
    return null;
  };
}

const clean = s => String(s ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

// The trade (from the name, else the CRM category) narrows a second query: "Cake of The Day bakery Panvel" finds what the exact name may miss.
const tradeOf = (name, category) => clean(tradeFromName(name) ?? String(category ?? '').split('/')[0]).toLowerCase();
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** The client's own website from a search: not a directory, and its address must carry the business name (pickOfficialWebsite). skip: an address already found not to work. */
export async function searchWebsite(search, { business, city, category }, { skip = null } = {}) {
  const name = clean(business);
  if (!search || !name || !clean(city)) return null;
  const trade = tradeOf(name, category);
  for (const q of [`"${name}" ${clean(city)}`, ...(trade ? [`${name} ${trade} ${clean(city)} official website`] : [])]) {
    const r = await search(q);
    if (!r) return null;   // no provider left this month: no second request
    const results = skip ? r.results.filter(x => hostOf(x.url) !== hostOf(skip)) : r.results;
    const pick = ENGINE.pickOfficialWebsite({ lines: [], results }, { businessName: name, website: '' });
    if (pick.url) return { url: pick.url, provider: r.provider };
  }
  return null;
}

// Does a search result place the account in the client's city? The city in its handle ("kayanibakerypune"), title or snippet.
const squash = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const namesCity = (city, handle, text) => !!squash(city) && (squash(handle).includes(squash(city)) || ENGINE.matchEntity(clean(city), `${text ?? ''}`));

/**
 * An Instagram profile whose handle or title carries the business name. Only profile addresses count (no posts or reels).
 * cityMatch: false when no result with the name also names the city: a same-name account elsewhere (@zarafitnessuk for a Kharghar studio, 7 Dec)
 * is then only a candidate for the BA to confirm, never a finding.
 */
export async function searchInstagram(search, { business, city, category }) {
  const name = clean(business);
  if (!search || !name || !clean(city)) return null;
  const trade = tradeOf(name, category);
  let candidate = null;
  for (const q of [`${name} ${clean(city)} instagram`, ...(trade ? [`"${name}" ${trade} instagram`] : [])]) {
    const r = await search(q, ['instagram.com']);
    if (!r) break;
    for (const x of r.results) {   // the domain filter is a preference for some providers, so the address is checked here as well
      const handle = socialLinks([x.url]).instagramHandle;
      if (!handle || !ENGINE.brandMatch(name, `${handle} ${x.title}`)) continue;
      if (namesCity(city, handle, `${x.title} ${x.snippet ?? ''}`)) return { handle, url: x.url, provider: r.provider, cityMatch: true };
      candidate ??= { handle, url: x.url, provider: r.provider, cityMatch: false };
    }
  }
  return candidate;
}
