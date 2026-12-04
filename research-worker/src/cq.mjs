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
