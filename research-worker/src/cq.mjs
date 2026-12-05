// The bridge to the Customer Qualification research rules (vendor/cq-engine.mjs, copied unchanged, see vendor/cq-provenance.json).
// This file only turns CRM data into the shapes those rules read and back. It makes no network call and uses no paid service: the paid part of the
// original (a web-search model and a report-writing model) is not reachable from here. The original's tested rules decide; nothing here adds a fact.
import * as ENGINE from '../vendor/cq-engine.mjs';

export { ENGINE };

// The CRM's free-text category -> the trade names the engine knows. First match wins; no match means "no trade", never a guess.
const TRADES = [
  ['fashion', /boutique|fashion|garment|cloth|apparel|saree|sari|kurti|ethnic|tailor|lehenga|\bwear\b/i],
  ['jewellery', /jewel|gold|diamond|silver/i],
  ['salon', /salon|saloon|\bspa\b|parlou?r|beauty|hair|barber/i],
  ['clinic', /clinic|doctor|dental|dentist|hospital|physio|medical/i],
  ['coaching', /coaching|classes|academy|tuition|institute|tutorial/i],
  ['automobile', /garage|motors|automobile|\bcar\b|\bbike\b|showroom/i],
  ['realestate', /real estate|realty|property|builder|developer/i],
  ['food', /restaurant|cafe|café|food|bakery|sweet|mithai|dhaba|eatery|kitchen/i],
];

/** 'fashion' | 'jewellery' | ... | '' for the category on the lead. */
export function businessTypeOf(category) {
  const t = String(category ?? '');
  return TRADES.find(([, re]) => re.test(t))?.[0] ?? '';
}

/** The CRM lead ({ business, category, city }) as the engine's job. Language is English: this worker writes no translated text. */
export function cqJob(lead) {
  return { jobId: lead.jobId ?? 'crm', businessName: String(lead.business ?? ''), city: String(lead.city ?? ''), website: '', instagram: '', businessType: businessTypeOf(lead.category), language: 'en', answers: {}, businessModel: ['Retailer'], category: String(lead.category ?? '') };
}

// What a map tag says about the goods, in the words the engine's niche rules read.
const CLOTHES_WORDS = { sari: 'saree', saree: 'saree', women: 'womens clothing', men: 'mens clothing', children: 'kids clothing', baby: 'kids clothing', suits: 'formal wear', fashion: 'fashion' };
const tagWords = tags => {
  const t = tags ?? {};
  const out = [t.shop, t.amenity, t.craft, t.cuisine, t.description];
  for (const v of String(t.clothes ?? '').split(';')) out.push(CLOTHES_WORDS[v.trim()] ?? v.trim());
  return out.filter(Boolean).join(' ').replace(/[_;]/g, ' ');
};

/** One open-map listing as a rival: its tags are its words (an `other` source, so they weigh less than the shop's own pages; `about` is what its own website says), its place is its own address or, when the map gives none, the city it was found around. */
export function rivalFromMap(item, lead) {
  const tags = item.tags ?? {};
  const where = [tags['addr:suburb'], tags['addr:city'] ?? lead.city].filter(Boolean).join(' ');
  const id = String(item.sourceUrl ?? '').replace(/^.*openstreetmap\.org\//, 'osm-').replace(/\//g, '-') || `osm-${item.name}`;
  return { id, name: item.name, docs: [{ text: tagWords(tags), source: 'other' }, ...(item.about ? [{ text: item.about, source: 'own' }] : [])], sourceUrl: item.sourceUrl ?? '', listings: [], where, website: item.website ?? null, phone: item.phone ?? null };
}

/**
 * Sorts listings into direct, adjacent, national and rejected with the engine's gates. `about` is the client's own words (its site's title and description).
 * The CRM lead is a known business, so it counts as found. For a trade the engine has no word list for, the map's own category is all there is: the first few listings, said plainly.
 */
export function screenCompetitors({ lead, about = '', items = [] }) {
  const job = cqJob(lead);
  const docs = [{ text: job.category, source: 'owner' }, ...(about ? [{ text: about, source: 'own', id: 'W1' }] : [])].filter(d => d.text);
  const ownNiche = ENGINE.classifyNiche(job, docs);
  const sel = ENGINE.selectCompetitors(items.map(i => rivalFromMap(i, lead)), ownNiche, job, { ownSeen: true });
  const applicable = ownNiche.applicable !== false;
  return { applicable, ownNiche, direct: sel.direct, adjacent: sel.adjacent, national: sel.national, rejected: sel.rejected, decisions: sel.decisions, note: applicable ? '' : "This kind of business has no niche rules yet: these are the map's own category, not checked for what they sell." };
}

/** A rating and review count from a page's own words: { rating, reviews, ratingType } with null for what the text does not say. */
export function parseReviews(text) {
  const n = ENGINE.extractNumbers(String(text ?? ''));
  return { rating: n?.rating ?? null, reviews: n?.reviews ?? null, ratingType: n?.ratingType ?? '' };
}

/**
 * Is the website (and the Instagram account it links to) this business? The engine's own name matcher (brandMatch: a brand often drops a word) on the
 * page title and the page's own words, plus the city on the page. CONFIRMED: name and city on the site. LIKELY: name only. UNCERTAIN: the site did not
 * load, or loaded without the name (it may be another business or an old domain): the screen then asks the BA to confirm before using any finding.
 */
// Further signals: mapListing ({ linksWebsite }) is the business's own OpenStreetMap listing, matched by name and city (findBusiness), and whether it
// links to this website; searchedHandle is an Instagram account found by a web search. A website with the name and either the city or its own map
// listing pointing to it is CONFIRMED. With no readable website, a map listing plus an Instagram account that both carry the name is LIKELY.
export function identityCheck({ business, city, website, about = '', instagramHandle = null, mapListing = null, searchedHandle = null }) {
  const mapNote = mapListing ? [`An OpenStreetMap listing with the name "${business}" in ${city} was found.`] : [];
  if (!website || website.state !== 'VERIFIED_PRESENT') {
    const handle = [instagramHandle, searchedHandle].find(h => h && ENGINE.brandMatch(business, h));
    if (mapListing && handle) return { confidence: 'LIKELY', evidence: ['No website of this business could be read.', ...mapNote, `The Instagram account @${handle} carries the business name.`] };
    return { confidence: 'UNCERTAIN', evidence: ['No website of this business could be read, so nothing confirms which business the findings belong to.', ...mapNote] };
  }
  // the site's own host counts too: many small-business pages are titled "Home" and carry the brand only in the domain (kayanibakerypune.com)
  let host = '';
  try { host = new URL(website.evidenceUrl ?? '').hostname.replace(/^www./, ''); } catch { /* no address: the page text alone */ }
  const text = `${website.detail ?? ''} ${about} ${host}`;
  const evidence = [];
  const named = ENGINE.brandMatch(business, text);
  if (named) evidence.push(`The business name "${business}" appears on the website.`);
  else evidence.push(`The website loaded but the name "${business}" was not found on it: it may be another business or an old address. Confirm the website with the client.`);
  const inCity = !!city && ENGINE.matchEntity(city, about);
  if (inCity) evidence.push(`The city "${city}" appears on the website.`);
  const mapLinks = !!mapListing?.linksWebsite;
  if (mapLinks) evidence.push(`The business's own OpenStreetMap listing in ${city} links to this website.`);
  if (instagramHandle) evidence.push(`The Instagram account @${instagramHandle} is the one this website links to.`);
  return { confidence: named && (inCity || mapLinks) ? 'CONFIRMED' : named || (mapLinks && inCity) ? 'LIKELY' : 'UNCERTAIN', evidence };
}
