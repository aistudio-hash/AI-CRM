// Competitor discovery from free open map data (OpenStreetMap via the public Overpass service): nearby businesses of the same category.
// Only what the map data says is reported. A competitor with no website listed is "to confirm", never "has no website"; an empty result proves nothing.
// shortcut: the city is looked up by NAME only (first match), so a name shared by two cities can resolve to the wrong one; add the state/country when the contact has it.
// Why a coordinate search: asking Overpass for a whole named area takes ~30 s and often fails; a radius around a point answers in seconds.

// Public Overpass servers (listed on the OpenStreetMap wiki). Each is slow or busy at times, so they are tried in turn.
export const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const RADIUS_M = 8000;
export const AGENT = 'amuwa-research-worker/0.1 (free, low volume: one lookup per research job)';

// Nominatim's usage policy: at most one request a second. Every lookup here and in discover.mjs waits its turn (tests set ms to 0).
export const pacing = { ms: 1100, retryMs: 8000 };   // retryMs: the pause before the one second round when every Overpass server failed
let nextNominatim = 0;
export async function nominatimTurn() {
  const wait = nextNominatim - Date.now();
  nextNominatim = Math.max(Date.now(), nextNominatim) + pacing.ms;
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
}
// Map answers kept for a day per category and ~100 m point, so a retry or a second client in the same area asks the free servers once.
const DAY_MS = 864e5, CACHE_MAX = 200;
export const newMapCache = () => new Map();
const cached = (cache, key) => { const hit = cache?.get(key); return hit && Date.now() - hit.at < DAY_MS ? hit.value : undefined; };
const remember = (cache, key, value) => { if (!cache) return; cache.set(key, { at: Date.now(), value }); if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value); };

// Category words typed on a contact -> map tags. First match wins, so specific words come before general ones.
const CATEGORIES = [
  [/dent/i, ['amenity=dentist', 'healthcare=dentist']],
  [/hospital(?!ity)/i, ['amenity=hospital']],
  [/healthcare|health care/i, ['amenity=clinic', 'amenity=doctors', 'amenity=hospital']],
  [/pharm|chemist|medical store/i, ['amenity=pharmacy']],
  [/clinic|doctor|physician|medical/i, ['amenity=clinic', 'amenity=doctors']],
  [/optic|eye/i, ['shop=optician']],
  [/\bvet|veterin|\bpet\b/i, ['amenity=veterinary']],
  [/restaurant|dhaba|eatery/i, ['amenity=restaurant']],
  [/cafe|coffee/i, ['amenity=cafe']],
  [/bakery/i, ['shop=bakery']],
  [/sweet|mithai|confection|halwai/i, ['shop=confectionery', 'shop=pastry']],
  [/cosmetic/i, ['shop=cosmetics']],
  [/salon|beauty|parlou?r|barber/i, ['shop=hairdresser', 'shop=beauty']],
  [/\bspa\b|massage/i, ['shop=massage', 'leisure=spa']],
  [/gym|fitness/i, ['leisure=fitness_centre']],
  [/coaching|tuition|classes|academy|institute/i, ['amenity=prep_school']],
  [/education|college/i, ['amenity=school', 'amenity=college', 'amenity=prep_school']],
  [/school/i, ['amenity=school']],
  [/hotel|lodge|resort|hospitality/i, ['tourism=hotel']],
  [/travel|tour/i, ['shop=travel_agency', 'office=travel_agent']],
  [/jewel/i, ['shop=jewelry']],
  [/cloth|garment|boutique|apparel|saree|sari|kurti|ethnic|fashion|tailor/i, ['shop=clothes']],
  [/grocery|supermarket|kirana|general store/i, ['shop=supermarket', 'shop=convenience']],
  [/real estate|property|builder/i, ['office=estate_agent']],
  [/lawyer|advocate|legal/i, ['office=lawyer']],
  [/account|chartered|tax/i, ['office=accountant']],
  [/garage|car repair|mechanic|auto/i, ['shop=car_repair']],
];

// Trade words in a business's own name -> a category the lookup above knows. Used before a broad CRM category, so a dental clinic filed
// under "Healthcare" is compared with dentists (not hospitals) and a bakery filed under "Restaurant / Food" with bakeries.
const NAME_TRADES = [
  [/dent/i, 'Dental clinic'],
  [/bakery|bakers|\bcakes?\b|patisserie/i, 'Bakery'],
  [/salon|saloon|parlou?r|barber/i, 'Beauty salon'],
  [/\bgym|gymnas|fitness/i, 'Fitness gym'],
  [/jewel/i, 'Jewellery'],
  [/supermarket|hypermarket|grocery|kirana/i, 'Supermarket'],
  [/school/i, 'School'],
  [/rheumat|arthritis|orthop|physio/i, 'Clinic'],
];
/** The trade a business name states, as a category ('Dental clinic', 'Bakery', ...), or null when the name says none. */
export const tradeFromName = name => NAME_TRADES.find(([re]) => re.test(String(name ?? '')))?.[1] ?? null;

/** Map tags for a category text, or null when it is empty or not one we can look up. */
export function categoryFilters(category) {
  const t = String(category ?? '').trim();
  if (!t) return null;
  return CATEGORIES.find(([re]) => re.test(t))?.[1] ?? null;
}

const norm = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const webAddress = raw => {
  const t = String(raw ?? '').trim();
  try { const u = new URL(t); return u.protocol === 'http:' || u.protocol === 'https:' ? t : null; } catch { return null; }
};
// The map tags that say what a business sells and where; nothing else from the record (no contact details, no notes) is kept.
const TAG_KEYS = ['shop', 'amenity', 'craft', 'cuisine', 'clothes', 'description', 'addr:suburb', 'addr:city'];
const keptTags = tags => Object.fromEntries(TAG_KEYS.filter(k => tags?.[k]).map(k => [k, String(tags[k]).slice(0, 120)]));
const safeText = s => String(s ?? '').replace(/[^\p{L}\p{N} .'-]/gu, ' ').replace(/\s+/g, ' ').trim();   // nothing that could change the query

/** findCompetitors({ category, city, ownName, limit, fetchImpl, now }) -> { state, detail, source, items:[{ name, website, phone, sourceUrl }] } */
/** findCompetitors({ category, city, ownName, mapTag }): mapTag (e.g. "shop=bakery", from the business's own map listing) is used when the category is too general to look up ("Retail"). */
/** fallback (optional, geoapify.mjs): asked when the free OpenStreetMap servers fail or find no one of this trade. cache (optional, newMapCache()): answers kept for a day. */
export async function findCompetitors({ category, city, ownName, mapTag = null, limit = 6, fetchImpl = fetch, now = () => new Date().toISOString(), fallback = null, cache = null }) {
  const empty = (state, detail, url = ENDPOINTS[0]) => ({ state, detail, items: [], source: { url, provider: 'openstreetmap', checkedAt: now() } });
  // the business's own map listing says best what it is (a bakery filed under "Restaurant / Food" is compared with bakeries); else the category on file
  const filters = (/^(shop|amenity|craft|office|leisure|tourism|healthcare)=[a-z_]+$/.test(mapTag ?? '') ? [mapTag] : null) ?? categoryFilters(category);
  const place = safeText(city);
  if (!place) return empty('REQUIRES_CONFIRMATION', 'The client has no city on file, so nearby competitors cannot be looked up. Add the city or ask the client.');
  if (!filters) return empty('REQUIRES_CONFIRMATION', 'The business category is missing or not one this lookup knows. Confirm the category with the client.');
  const busy = res => (res.status === 429 || res.status >= 500 ? 'The free map service is busy. Try again in a few minutes.' : 'The free map service did not answer.');
  let data, used, lastBusy = 'The free map service did not answer.';
  const listResult = (items, provider) => {
    const own = norm(ownName), seen = new Set(own ? [own] : []), out = [];
    for (const x of items) { if (!x.name || seen.has(norm(x.name))) continue; seen.add(norm(x.name)); out.push(x); }   // duplicates and the client itself
    out.sort((a, b) => Number(!!b.website) - Number(!!a.website));   // stable: those we can check come first
    if (!out.length) return empty('NO_VERIFIED_RESULT', 'No other businesses of this type were found in the free map data. This does not mean there are none.');
    return { state: 'VERIFIED_PRESENT', detail: `${Math.min(out.length, limit)} ${safeText(category || mapTag).toLowerCase()} businesses within ${RADIUS_M / 1000} km of ${place}, from open map data.`, items: out.slice(0, limit), source: { url: used, provider, checkedAt: now() } };
  };
  // the free servers failed: the fallback provider when one is set up, else the reason
  const failed = async reason => {
    let alt = null;
    try { alt = fallback ? await fallback({ category, city: place, ownName, filters }) : null; } catch { alt = null; }
    if (!alt?.length) return empty('UNABLE_TO_VERIFY', reason);
    used = 'https://www.geoapify.com/';
    return listResult(alt, 'geoapify (OpenStreetMap data)');
  };
  try {
    // 1. where is the city (one request, as the service's fair-use rules ask)
    const cityKey = `city|${place.toLowerCase()}`;
    let point = cached(cache, cityKey);
    if (!point) {
      await nominatimTurn();
      const geoRes = await fetchImpl(`${NOMINATIM}?format=jsonv2&limit=1&q=${encodeURIComponent(place)}`, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(15_000) });
      if (!geoRes.ok) return failed(busy(geoRes));
      const hit = (await geoRes.json())?.[0];
      point = { lat: Number(hit?.lat), lon: Number(hit?.lon) };
      if (!hit || !Number.isFinite(point.lat) || !Number.isFinite(point.lon) || Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180) return empty('REQUIRES_CONFIRMATION', 'The city on file could not be found on the map. Check its spelling or ask the client.');
      remember(cache, cityKey, point);
    }
    const { lat, lon } = point;
    const key = `${filters.join(',')}|${lat.toFixed(3)},${lon.toFixed(3)}`;
    const saved = cached(cache, key);
    if (saved) ({ data, used } = saved);
    // 2. businesses of that category within the radius; only numbers from step 1 enter the query
    const query = `[out:json][timeout:25];(${filters.map(f => { const [k, v] = f.split('='); return `nwr["${k}"="${v}"](around:${RADIUS_M},${lat},${lon});`; }).join('')});out tags center 100;`;
    // every server once, and when all failed (they answer busy pages under load) one more round after a pause: at most 6 requests
    for (const endpoint of saved ? [] : [...ENDPOINTS, null, ...ENDPOINTS]) {
      if (endpoint === null) { if (data) break; await new Promise(r => setTimeout(r, pacing.retryMs)); continue; }
      if (data) break;
      try {
        const res = await fetchImpl(endpoint, { method: 'POST', headers: { 'User-Agent': AGENT, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(60_000) });
        if (!res.ok) { lastBusy = busy(res); continue; }
        const body = await res.json();
        if (!Array.isArray(body?.elements)) { lastBusy = 'The free map service is busy. Try again in a few minutes.'; continue; }   // a timed-out query answers 200 with a remark and no results
        data = body; used = endpoint; break;
      } catch { lastBusy = 'The free map service could not be reached. Try again later.'; }
    }
    if (!data) return failed(lastBusy);
    if (!saved) remember(cache, key, { data, used });
  } catch { return failed('The free map service could not be reached. Try again later.'); }

  const found = listResult((data?.elements ?? []).map(e => ({ name: String(e.tags?.name ?? '').trim(), tags: keptTags(e.tags), website: webAddress(e.tags?.website ?? e.tags?.['contact:website']),
    phone: (e.tags?.phone ?? e.tags?.['contact:phone'] ?? null), sourceUrl: `https://www.openstreetmap.org/${e.type}/${e.id}` })), 'openstreetmap');
  if (found.state !== 'NO_VERIFIED_RESULT' || !fallback) return found;
  // the free servers answered with nobody of this trade: Geoapify's map categories may still find some; else the plain "none found"
  const alt = await failed(found.detail);
  return alt.state === 'VERIFIED_PRESENT' ? alt : found;
}

const COLUMNS = ['website', 'booking', 'whatsapp', 'chat', 'mobile'];
/** The comparison columns from one website's findings. A column with no finding is to confirm, never a gap. */
export function comparisonSignals(findings) {
  return Object.fromEntries(COLUMNS.map(k => [k, findings.find(f => f.key === k)?.state ?? 'REQUIRES_CONFIRMATION']));
}
