// Business discovery from free OpenStreetMap data, used when no website is on file: the client's own map listing, found by name and city
// (Nominatim, one request per research job, as its fair-use rules ask). Only a listing whose name is this business's is used, and only the
// website and Instagram it lists are taken (no phone numbers or other contact details). Anything that cannot be reached is "not found", never a guess.
import { ENGINE } from './cq.mjs';
import { AGENT, nominatimTurn, webAddress } from './competitors.mjs';
import { socialLinks } from './social.mjs';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';

/** An Instagram tag as a handle: "https://instagram.com/x", "@x" or "x" -> "x"; anything else -> null. */
export const handleOf = raw => {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) return socialLinks([t]).instagramHandle;
  const h = t.replace(/^@/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(h) ? h : null;
};

/** findBusiness({ business, city }) -> { name, address, website, instagram, sourceUrl, mapTag } of the business's own map listing, or null when none matches.
 *  fallback (optional, geoapify.mjs business): asked when Nominatim has no matching listing or does not answer. */
export async function findBusiness({ business, city }, { fetchImpl = fetch, fallback = null } = {}) {
  if (!business?.trim() || !city?.trim()) return null;
  let own = null;
  try { own = await nominatimBusiness({ business, city }, fetchImpl); } catch { own = null; }
  if (own || !fallback) return own;
  try { return await fallback({ business, city }); } catch { return null; }
}

async function nominatimBusiness({ business, city }, fetchImpl) {
  await nominatimTurn();
  const res = await fetchImpl(`${NOMINATIM}?format=jsonv2&limit=5&extratags=1&q=${encodeURIComponent(`${business}, ${city}`)}`,
    { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const hits = await res.json();
  // this business's name, and an address in the lead's city (a shop of the same name elsewhere is another business)
  const hit = (Array.isArray(hits) ? hits : []).find(h => typeof h?.name === 'string' && h.name.trim() && ENGINE.brandMatch(business, h.name)
    && String(h.display_name ?? '').toLowerCase().includes(city.trim().toLowerCase()));
  if (!hit) return null;
  const t = hit.extratags ?? {};
  return {
    name: hit.name,
    address: typeof hit.display_name === 'string' ? hit.display_name.slice(0, 300) : null,
    website: webAddress(t.website ?? t['contact:website'] ?? t.url),
    instagram: handleOf(t['contact:instagram'] ?? t.instagram),
    sourceUrl: `https://www.openstreetmap.org/${hit.osm_type}/${hit.osm_id}`,
    // what the map says the business is (e.g. "shop=bakery"): the competitor lookup uses it when the category on file is too general
    mapTag: /^[a-z_]+$/.test(hit.category ?? '') && /^[a-z_]+$/.test(hit.type ?? '') ? `${hit.category}=${hit.type}` : null,
  };
}
