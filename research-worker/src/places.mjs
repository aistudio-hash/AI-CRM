// Google Places API (New), the official service (no page reading): the client's own Google listing, and nearby businesses of the same kind.
// Off unless GOOGLE_PLACES_API_KEY is set, and every request is counted against Google's free monthly allowance (quota.mjs) first.
// Google's terms: only the place ID may be stored. Names, addresses, ratings and review counts are used here only to match and sort, and the
// report keeps the place ID; the CRM shows the details live from Google with "Google Maps" attribution (server/ba/googlePlaces.ts).
import { ENGINE } from './cq.mjs';
import { matchListing } from './google.mjs';

const SEARCH = 'https://places.googleapis.com/v1/places:searchText';
// The client's own listing: rating, review count and website are Enterprise fields (one Text Search Enterprise request). No phone number.
export const OWN_MASK = 'places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.websiteUri,places.businessStatus,places.primaryType,places.primaryTypeDisplayName,places.location';
// Nearby businesses: Pro fields only (one Text Search Pro request). No rating, website or phone, so nothing here bills as Enterprise.
export const NEAR_MASK = 'places.id,places.displayName,places.formattedAddress,places.businessStatus,places.primaryType,places.primaryTypeDisplayName';
const RADIUS_M = 8000;
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;

/** A Google Maps link built from the place ID (the one Places value that may be stored). */
export const placeLink = id => `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(id)}`;
const clean = s => String(s ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();   // no "[QA]" test tags in what Google is asked

/** placesClient(key, { quota, fetchImpl }) -> null without a key, else { own(job), nearby(job) }; each returns null when Google could not be asked. */
export function placesClient(key, { quota, fetchImpl = fetch } = {}) {
  if (!key) return null;
  const ask = async (sku, mask, body) => {
    if (!quota?.take(sku)) return null;   // the free allowance is used up: nothing is sent
    let res;
    try { res = await fetchImpl(SEARCH, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': mask }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }); }
    catch { return null; }
    if (res.status === 403 || res.status === 401) { quota.pause('places_text_enterprise'); quota.pause('places_text_pro'); return null; }   // key refused or API/billing not enabled
    if (!res.ok) return null;   // 429 (rate) or a server error: this lookup falls back, the next one tries again
    const data = await res.json().catch(() => null);
    return Array.isArray(data?.places) ? data.places : [];
  };
  const asPlace = p => ({ id: PLACE_ID.test(p?.id ?? '') ? p.id : null, name: p?.displayName?.text ?? '', address: p?.formattedAddress ?? '', rating: p?.rating ?? null,
    count: p?.userRatingCount ?? null, website: p?.websiteUri ?? null, status: p?.businessStatus ?? null, type: p?.primaryType ?? null, typeLabel: p?.primaryTypeDisplayName?.text ?? null,
    location: Number.isFinite(p?.location?.latitude) && Number.isFinite(p?.location?.longitude) ? { latitude: p.location.latitude, longitude: p.location.longitude } : null });
  return {
    /** { kind: 'one' | 'several' | 'none' | 'unknown', place? } for the client's own listing, or null when Google was not asked. */
    async own({ business, city }) {
      const name = clean(business), town = clean(city);
      if (!name || !town) return { kind: 'unknown' };
      const got = await ask('places_text_enterprise', OWN_MASK, { textQuery: `${name} ${town}`, pageSize: 5, regionCode: 'IN', languageCode: 'en' });
      if (!got) return null;
      // a listing counts only when its name carries the client's distinctive words and its address is in the client's city
      const inCity = got.map(asPlace).filter(p => p.id && p.status !== 'CLOSED_PERMANENTLY' && p.address.toLowerCase().includes(town.toLowerCase()));
      const m = matchListing(name, town, inCity);
      return m.kind === 'one' ? { kind: 'one', place: m.candidate } : { kind: m.kind };
    },
    /** Nearby businesses of the same kind as items for the competitor screening, or null when Google was not asked. */
    async nearby({ business, category, city, near = null }) {
      const town = clean(city), kind = clean(near?.typeLabel || category);
      if (!town || !kind) return null;
      const body = { textQuery: `${kind} in ${town}`, pageSize: 10, regionCode: 'IN', languageCode: 'en',
        ...(near?.location ? { locationBias: { circle: { center: near.location, radius: RADIUS_M } } } : {}) };
      const got = await ask('places_text_pro', NEAR_MASK, body);
      if (!got) return null;
      return got.map(asPlace).filter(p => p.id && p.id !== near?.id && p.status !== 'CLOSED_PERMANENTLY' && p.name && !ENGINE.brandMatch(clean(business), p.name))
        .map(p => ({ name: p.name, placeId: p.id, tags: { description: p.typeLabel ?? kind }, website: null, phone: null, sourceUrl: placeLink(p.id) }));
    },
  };
}

/**
 * The client's Google listing as the research's google_listing finding and reviews, plus what the rest of the run may use (the website
 * Google lists, to be opened and checked like one on file, and where the listing is, to look for competitors around it). null: not asked.
 */
export async function googlePlaceListing(client, job, now = () => new Date().toISOString()) {
  const r = client ? await client.own(job).catch(() => null) : null;
  if (!r) return null;
  const at = now();
  const out = (state, detail, extra = {}) => ({
    finding: { key: 'google_listing', state, evidenceUrl: extra.url ?? null, detail, checkedAt: at },
    reviews: { state, origin: 'google', rating: null, count: null, placeId: extra.placeId ?? null, evidenceUrl: extra.url ?? null, detail, checkedAt: at },
    website: extra.website ?? null, near: extra.near ?? null, placeId: extra.placeId ?? null,
  });
  if (r.kind === 'unknown') return out('REQUIRES_CONFIRMATION', 'The business name or city is missing, so Google Maps was not searched. Confirm the listing by hand.');
  if (r.kind === 'several') return out('REQUIRES_CONFIRMATION', 'More than one Google Maps listing in this city carries this business name. Confirm which one is the client\'s.');
  if (r.kind === 'none') return out('NO_VERIFIED_RESULT', 'Google Maps returned no listing with this business name in this city. This does not prove the client has none.');
  const p = r.place, url = placeLink(p.id);
  return out('VERIFIED_PRESENT', 'Google Maps lists this business (matched by its name and city). Its name, address, rating and review count are shown live from Google Maps.',
    { url, placeId: p.id, website: p.website, near: { id: p.id, location: p.location, typeLabel: p.typeLabel } });
}
