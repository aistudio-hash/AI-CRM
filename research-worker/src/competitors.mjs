// Competitor discovery from free open map data (OpenStreetMap via the public Overpass service): nearby businesses of the same category.
// Only what the map data says is reported. A competitor with no website listed is "to confirm", never "has no website"; an empty result proves nothing.
// shortcut: the city is looked up by NAME only (first match), so a name shared by two cities can resolve to the wrong one; add the state/country when the contact has it.
// Why a coordinate search: asking Overpass for a whole named area takes ~30 s and often fails; a radius around a point answers in seconds.

// Public Overpass servers (listed on the OpenStreetMap wiki). Each is slow or busy at times, so they are tried in turn.
export const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const RADIUS_M = 8000;
const AGENT = 'amuwa-research-worker/0.1 (free, low volume: one lookup per research job)';

// Category words typed on a contact -> map tags. First match wins, so specific words come before general ones.
const CATEGORIES = [
  [/dent/i, ['amenity=dentist', 'healthcare=dentist']],
  [/hospital/i, ['amenity=hospital']],
  [/pharm|chemist|medical store/i, ['amenity=pharmacy']],
  [/clinic|doctor|physician|medical/i, ['amenity=clinic', 'amenity=doctors']],
  [/optic|eye/i, ['shop=optician']],
  [/\bvet|veterin|\bpet\b/i, ['amenity=veterinary']],
  [/restaurant|dhaba|eatery/i, ['amenity=restaurant']],
  [/cafe|coffee/i, ['amenity=cafe']],
  [/bakery/i, ['shop=bakery']],
  [/salon|beauty|parlou?r|barber/i, ['shop=hairdresser', 'shop=beauty']],
  [/\bspa\b|massage/i, ['shop=massage', 'leisure=spa']],
  [/gym|fitness/i, ['leisure=fitness_centre']],
  [/coaching|tuition|classes|academy|institute/i, ['amenity=prep_school']],
  [/school/i, ['amenity=school']],
  [/hotel|lodge|resort/i, ['tourism=hotel']],
  [/jewel/i, ['shop=jewelry']],
  [/cloth|garment|boutique|apparel|saree|sari|kurti|ethnic|fashion|tailor/i, ['shop=clothes']],
  [/grocery|supermarket|kirana|general store/i, ['shop=supermarket', 'shop=convenience']],
  [/real estate|property|builder/i, ['office=estate_agent']],
  [/lawyer|advocate|legal/i, ['office=lawyer']],
  [/account|chartered|tax/i, ['office=accountant']],
  [/garage|car repair|mechanic|auto/i, ['shop=car_repair']],
];

/** Map tags for a category text, or null when it is empty or not one we can look up. */
export function categoryFilters(category) {
  const t = String(category ?? '').trim();
  if (!t) return null;
  return CATEGORIES.find(([re]) => re.test(t))?.[1] ?? null;
}

const norm = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const webAddress = raw => {
  const t = String(raw ?? '').trim();
  try { const u = new URL(t); return u.protocol === 'http:' || u.protocol === 'https:' ? t : null; } catch { return null; }
};
// The map tags that say what a business sells and where; nothing else from the record (no contact details, no notes) is kept.
const TAG_KEYS = ['shop', 'amenity', 'craft', 'cuisine', 'clothes', 'description', 'addr:suburb', 'addr:city'];
const keptTags = tags => Object.fromEntries(TAG_KEYS.filter(k => tags?.[k]).map(k => [k, String(tags[k]).slice(0, 120)]));
const safeText = s => String(s ?? '').replace(/[^\p{L}\p{N} .'-]/gu, ' ').replace(/\s+/g, ' ').trim();   // nothing that could change the query

/** findCompetitors({ category, city, ownName, limit, fetchImpl, now }) -> { state, detail, source, items:[{ name, website, phone, sourceUrl }] } */
export async function findCompetitors({ category, city, ownName, limit = 6, fetchImpl = fetch, now = () => new Date().toISOString() }) {
  const empty = (state, detail, url = ENDPOINTS[0]) => ({ state, detail, items: [], source: { url, provider: 'openstreetmap', checkedAt: now() } });
  const filters = categoryFilters(category);
  const place = safeText(city);
  if (!place) return empty('REQUIRES_CONFIRMATION', 'The client has no city on file, so nearby competitors cannot be looked up. Add the city or ask the client.');
  if (!filters) return empty('REQUIRES_CONFIRMATION', 'The business category is missing or not one this lookup knows. Confirm the category with the client.');
  const busy = res => (res.status === 429 || res.status >= 500 ? 'The free map service is busy. Try again in a few minutes.' : 'The free map service did not answer.');
  let data, used, lastBusy = 'The free map service did not answer.';
  try {
    // 1. where is the city (one request, as the service's fair-use rules ask)
    const geoRes = await fetchImpl(`${NOMINATIM}?format=jsonv2&limit=1&q=${encodeURIComponent(place)}`, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(15_000) });
    if (!geoRes.ok) return empty('UNABLE_TO_VERIFY', busy(geoRes));
    const hit = (await geoRes.json())?.[0];
    const lat = Number(hit?.lat), lon = Number(hit?.lon);
    if (!hit || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return empty('REQUIRES_CONFIRMATION', 'The city on file could not be found on the map. Check its spelling or ask the client.');
    // 2. businesses of that category within the radius; only numbers from step 1 enter the query
    const query = `[out:json][timeout:25];(${filters.map(f => { const [k, v] = f.split('='); return `nwr["${k}"="${v}"](around:${RADIUS_M},${lat},${lon});`; }).join('')});out tags center 100;`;
    for (const endpoint of ENDPOINTS) {
      try {
        const res = await fetchImpl(endpoint, { method: 'POST', headers: { 'User-Agent': AGENT, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(60_000) });
        if (!res.ok) { lastBusy = busy(res); continue; }
        const body = await res.json();
        if (!Array.isArray(body?.elements)) { lastBusy = 'The free map service is busy. Try again in a few minutes.'; continue; }   // a timed-out query answers 200 with a remark and no results
        data = body; used = endpoint; break;
      } catch { lastBusy = 'The free map service could not be reached. Try again later.'; }
    }
    if (!data) return empty('UNABLE_TO_VERIFY', lastBusy);
  } catch { return empty('UNABLE_TO_VERIFY', 'The free map service could not be reached. Try again later.'); }

  const own = norm(ownName), seen = new Set(own ? [own] : []);
  const items = [];
  for (const e of data?.elements ?? []) {
    const name = String(e.tags?.name ?? '').trim();
    if (!name || seen.has(norm(name))) continue;
    seen.add(norm(name));
    items.push({ name, tags: keptTags(e.tags), website: webAddress(e.tags.website ?? e.tags['contact:website']), phone: (e.tags.phone ?? e.tags['contact:phone'] ?? null), sourceUrl: `https://www.openstreetmap.org/${e.type}/${e.id}` });
  }
  items.sort((a, b) => Number(!!b.website) - Number(!!a.website));   // stable: those we can check come first
  if (!items.length) return empty('NO_VERIFIED_RESULT', 'No other businesses of this type were found in the free map data. This does not mean there are none.');
  return { state: 'VERIFIED_PRESENT', detail: `${Math.min(items.length, limit)} ${safeText(category).toLowerCase()} businesses within ${RADIUS_M / 1000} km of ${place}, from open map data.`, items: items.slice(0, limit), source: { url: used, provider: 'openstreetmap', checkedAt: now() } };
}

const COLUMNS = ['website', 'booking', 'whatsapp', 'chat', 'mobile'];
/** The comparison columns from one website's findings. A column with no finding is to confirm, never a gap. */
export function comparisonSignals(findings) {
  return Object.fromEntries(COLUMNS.map(k => [k, findings.find(f => f.key === k)?.state ?? 'REQUIRES_CONFIRMATION']));
}
