// Geoapify (free plan: 3,000 credits a day, no billing), only when GEOAPIFY_API_KEY is set: the client's own listing when OpenStreetMap's
// Nominatim finds none, and nearby competitors when the free OpenStreetMap servers fail or find none. The competitor plan, parsing, duplicate
// merging, chain marking and cache are the Customer Qualification engine's own (vendor/cq-engine.mjs nearby*), unchanged. Geoapify serves
// OpenStreetMap data, so it adds no new facts; one shared counter keeps both lookups inside the free daily credits.
import { ENGINE, businessTypeOf } from './cq.mjs';
import { webAddress } from './competitors.mjs';
import { handleOf } from './discover.mjs';

const DAILY_CREDITS = 500;   // well inside the free 3,000 a day; a geocode and a places call cost 1 each
const GEOCODE = 'https://api.geoapify.com/v1/geocode/search';
// OpenStreetMap tags (competitors.mjs categoryFilters) -> Geoapify's own, narrower categories. The engine asks for a whole trade ('food' is restaurants,
// cafes and bakeries together); a bakery or a dentist is compared only with its own kind. Unknown tags keep the engine's request.
const NARROW = { 'shop=bakery': 'commercial.food_and_drink.bakery', 'shop=pastry': 'commercial.food_and_drink.bakery', 'shop=confectionery': 'commercial.food_and_drink.confectionery', 'amenity=dentist': 'healthcare.dentist', 'healthcare=dentist': 'healthcare.dentist', 'shop=supermarket': 'commercial.supermarket', 'shop=convenience': 'commercial.convenience', 'shop=hairdresser': 'service.beauty.hairdresser', 'shop=beauty': 'service.beauty', 'leisure=fitness_centre': 'sport.fitness', 'amenity=school': 'education.school', 'shop=jewelry': 'commercial.jewelry' };
const narrowOf = filters => [...new Set((filters ?? []).map(f => NARROW[f]).filter(Boolean))].join(',');
const MAP_KEYS = ['shop', 'amenity', 'craft', 'office', 'leisure', 'tourism', 'healthcare'];

const OSM_TYPE = { n: 'node', w: 'way', r: 'relation', node: 'node', way: 'way', relation: 'relation' };

/** geoapify(key) -> { nearby, business } sharing one daily credit counter, or null without a key. */
export function geoapify(key, { fetchImpl = fetch, nowMs = () => Date.now() } = {}) {
  if (!key) return null;
  const stores = {};   // the engine's cache per category set: the same kind around the same ~100 m point is asked for once a week at most
  let day = '', used = 0;
  const get = async url => {
    const today = new Date(nowMs()).toISOString().slice(0, 10);
    if (today !== day) { day = today; used = 0; }
    if (used >= DAILY_CREDITS) return null;
    used++;
    const res = await fetchImpl(`${url}&apiKey=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(20_000) });
    return res.ok ? res.json() : null;
  };

  /** nearby({ category, city, ownName, filters }) -> items | null (null: unknown trade, over the cap, or no answer). filters: the OpenStreetMap tags asked for. */
  const nearby = async ({ category, city, ownName, filters = null }) => {
    const narrow = narrowOf(filters);
    const job = { businessName: String(ownName ?? ''), city: String(city ?? ''), businessType: businessTypeOf(category) || (narrow ? 'other' : ''), category: String(category ?? '') };
    if (!job.businessType || !job.city.trim()) return null;   // a trade with no map categories: no guess from "other"
    const store = (stores[narrow || job.businessType] ??= {});
    try {
      const geo = ENGINE.nearbyGeocodePlan(job);
      const geoAnswer = geo.skip ? null : await get(geo.url);
      const plan = ENGINE.nearbyPlacesPlan(job, geoAnswer, store, nowMs());
      if (plan.url && narrow) { const u = new URL(plan.url); u.searchParams.set('categories', narrow); plan.url = u.href; }
      const answer = plan.url ? await get(plan.url) : null;
      const { places } = ENGINE.nearbyResult(job, plan, answer, store, nowMs());
      return places.length ? places.map(p => ({ name: p.name, tags: p.area ? { 'addr:suburb': p.area } : {}, website: p.website || null, phone: p.phone || null, sourceUrl: p.sourceUrl || 'https://www.geoapify.com/' })) : null;
    } catch { return null; }
  };

  /** business({ business, city }) -> the same shape as discover.mjs findBusiness, or null. Only a listing with this business's name in the lead's city. */
  const business = async ({ business: name, city }) => {
    if (!name?.trim() || !city?.trim()) return null;
    try {
      const answer = await get(`${GEOCODE}?format=json&limit=5&type=amenity&filter=countrycode:in&text=${encodeURIComponent(`${name}, ${city}`)}`);
      const want = city.trim().toLowerCase();
      const hit = (answer?.results ?? []).find(r => typeof r?.name === 'string' && r.name.trim() && ENGINE.brandMatch(name, r.name)
        && [r.city, r.county, r.suburb, r.state_district, r.formatted].some(v => String(v ?? '').toLowerCase().includes(want)));
      if (!hit) return null;
      const raw = hit.datasource?.raw ?? {};
      const osmType = OSM_TYPE[raw.osm_type], tagKey = MAP_KEYS.find(k => /^[a-z_]+$/.test(raw[k] ?? ''));
      return {
        name: hit.name,
        address: typeof hit.formatted === 'string' ? hit.formatted.slice(0, 300) : null,
        website: webAddress(raw.website ?? raw['contact:website'] ?? hit.website),
        instagram: handleOf(raw['contact:instagram'] ?? raw.instagram),
        sourceUrl: osmType && Number.isFinite(Number(raw.osm_id)) ? `https://www.openstreetmap.org/${osmType}/${Number(raw.osm_id)}` : 'https://www.geoapify.com/',
        mapTag: tagKey ? `${tagKey}=${raw[tagKey]}` : null,
      };
    } catch { return null; }
  };
  return { nearby, business };
}

/** geoapifyNearby(key) -> the competitor lookup alone (kept for callers and tests that only need it). */
export const geoapifyNearby = (key, opts) => geoapify(key, opts)?.nearby ?? null;
