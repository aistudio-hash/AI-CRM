/**
 * Google Places details, fetched live when a research page is opened. Google's terms allow only the place ID to be stored, so the research
 * report keeps place IDs and this reads the name, address, rating and review count from Google each time, never storing them. Off unless
 * GOOGLE_PLACES_API_KEY is set on the server (the key never reaches the browser). The page shows the result with "Google Maps" attribution.
 */
import type { BaResearchGooglePlace } from '../../shared/contracts.js';

const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
// The client's own listing: rating and review count are Enterprise fields (Place Details Enterprise). Competitors: Pro fields only.
export const OWN_FIELDS = 'id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri,businessStatus';
export const OTHER_FIELDS = 'id,displayName,formattedAddress,googleMapsUri,businessStatus';
const MAX_PLACES = 12;

/** The place ID inside a link the research worker built (https://www.google.com/maps/place/?q=place_id:ID), or null. */
export function placeIdOf(url: string | null | undefined): string | null {
  const m = /^https:\/\/www\.google\.com\/maps\/place\/\?q=place_id:([A-Za-z0-9_-]{10,300})$/.exec(String(url ?? ''));
  return m ? m[1] : null;
}

/** placeDetails(ownId, otherIds) -> { id: details } for the ids Google answered; {} without a key. A failed lookup is left out, never guessed. */
export async function placeDetails(ownId: string | null, otherIds: string[], env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): Promise<Record<string, BaResearchGooglePlace>> {
  const key = env.GOOGLE_PLACES_API_KEY?.trim();
  if (!key) return {};
  const ids = [...new Set([ownId, ...otherIds].filter((x): x is string => !!x && PLACE_ID.test(x)))].slice(0, MAX_PLACES);
  const out: Record<string, BaResearchGooglePlace> = {};
  await Promise.all(ids.map(async id => {
    try {
      const res = await fetchImpl(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?languageCode=en&regionCode=IN`, {
        headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': id === ownId ? OWN_FIELDS : OTHER_FIELDS },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return;
      const p = await res.json() as { displayName?: { text?: string }; formattedAddress?: string; rating?: number; userRatingCount?: number; googleMapsUri?: string; businessStatus?: string };
      out[id] = {
        name: typeof p.displayName?.text === 'string' ? p.displayName.text : null,
        address: typeof p.formattedAddress === 'string' ? p.formattedAddress : null,
        rating: typeof p.rating === 'number' ? p.rating : null,
        reviewCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
        mapsUrl: typeof p.googleMapsUri === 'string' && /^https:\/\//.test(p.googleMapsUri) ? p.googleMapsUri : `https://www.google.com/maps/place/?q=place_id:${id}`,
        status: typeof p.businessStatus === 'string' ? p.businessStatus : null,
      };
    } catch { /* this one is shown as a plain Google Maps link */ }
  }));
  return out;
}
