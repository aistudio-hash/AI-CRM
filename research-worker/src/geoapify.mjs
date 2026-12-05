// Fallback competitor lookup through Geoapify Places (free plan: 3,000 credits a day, no billing), used only when the free OpenStreetMap
// servers fail and only when GEOAPIFY_API_KEY is set. The plan, parsing, duplicate merging, chain marking and cache are the Customer
// Qualification engine's own (vendor/cq-engine.mjs nearby*), unchanged. Geoapify serves OpenStreetMap data, so it adds no new facts.
import { ENGINE, businessTypeOf } from './cq.mjs';

const DAILY_CREDITS = 500;   // well inside the free 3,000 a day; a geocode and a places call cost 1 each

/** geoapifyNearby(key) -> async ({ category, city, ownName }) => items | null (null: no key, unknown trade, over the cap, or no answer). */
export function geoapifyNearby(key, { fetchImpl = fetch, nowMs = () => Date.now() } = {}) {
  if (!key) return null;
  const store = {};   // the engine's cache: the same trade around the same ~100 m point is asked for once a week at most
  let day = '', used = 0;
  const get = async url => {
    const today = new Date(nowMs()).toISOString().slice(0, 10);
    if (today !== day) { day = today; used = 0; }
    if (used >= DAILY_CREDITS) return null;
    used++;
    const res = await fetchImpl(`${url}&apiKey=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(20_000) });
    return res.ok ? res.json() : null;
  };
  return async ({ category, city, ownName }) => {
    const job = { businessName: String(ownName ?? ''), city: String(city ?? ''), businessType: businessTypeOf(category), category: String(category ?? '') };
    if (!job.businessType || !job.city.trim()) return null;   // a trade the engine has no map categories for: no guess from "other"
    try {
      const geo = ENGINE.nearbyGeocodePlan(job);
      const geoAnswer = geo.skip ? null : await get(geo.url);
      const plan = ENGINE.nearbyPlacesPlan(job, geoAnswer, store, nowMs());
      const answer = plan.url ? await get(plan.url) : null;
      const { places } = ENGINE.nearbyResult(job, plan, answer, store, nowMs());
      return places.length ? places.map(p => ({ name: p.name, tags: p.area ? { 'addr:suburb': p.area } : {}, website: p.website || null, phone: p.phone || null, sourceUrl: p.sourceUrl || 'https://www.geoapify.com/' })) : null;
    } catch { return null; }
  };
}
