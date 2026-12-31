/**
 * The brands of the client's quotation page: the industries they can be mapped to, the rule that keeps a client's own brand off their own
 * page, and the built-in logos the page showed before the brand list existed (used only until migration 20270714000100 is run).
 */
import type { TrustedBrand } from './contracts.js';

export const BRAND_TRADES = [
  ['realestate', 'Real Estate'], ['salon', 'Beauty & Salon'], ['jewellery', 'Jewellery'], ['fashion', 'Fashion & Apparel'], ['fitness', 'Fitness'],
  ['education', 'Education'], ['healthcare', 'Healthcare'], ['restaurant', 'Restaurant & Café'], ['bakery', 'Bakery'], ['retail', 'Retail'],
  ['technology', 'Technology'], ['manufacturing', 'Manufacturing']
] as const;
export type BrandTrade = (typeof BRAND_TRADES)[number][0];

// words that say what a business is, not who it is
const GENERIC = new Set(['the', 'and', 'jewellers', 'jewellery', 'jewelers', 'gold', 'diamonds', 'salon', 'classes', 'academy', 'developers', 'estate', 'gym', 'pvt', 'private', 'ltd', 'limited', 'llp']);
const words = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

/** True when the brand is the quotation's recipient ("PNG Jewellers, Kharghar" never sees "PNG Jewellers"). */
export function isOwnBrand(brand: string, business: string | null | undefined): boolean {
  const b = words(brand), own = words(business ?? '');
  const core = b.filter(w => !GENERIC.has(w));
  if (!core.length || !own.length) return false;
  return core.every(w => own.includes(w)) || own.join('').includes(core.join('')) && core.join('').length >= 6;
}

const built = (file: string, name: string, ...trades: BrandTrade[]) => ({ id: file, name, logo: `/logos/clients/${file}.png`, trades });
const BUILT_IN = [
  built('tanishq', 'Tanishq', 'jewellery'),
  built('reliance-trends', 'Reliance Trends', 'fashion'),
  built('malabar-gold', 'Malabar Gold & Diamonds', 'jewellery'),
  built('png-jewellers', 'PNG Jewellers', 'jewellery'),
  built('maharaja-jewellers', 'Maharaja Jewellers', 'jewellery'),
  built('sai-ram-jewellers', 'Sai Ram Jewellers', 'jewellery'),
  built('bharati-vidyapeeth', 'Bharati Vidyapeeth', 'education'),
  built('lodha', 'Lodha', 'realestate'),
  built('jk-shah-classes', 'J.K. Shah Classes', 'education'),
  built('disha-academy', 'Disha Academy', 'education'),
  built('kolte-patil', 'Kolte-Patil Developers', 'realestate'),
  built('tigereye-estate', 'TigerEye Estate', 'realestate'),
  built('raymond', 'Raymond', 'fashion'),
  built('cambridge', 'Cambridge', 'fashion'),
  built('peter-england', 'Peter England', 'fashion'),
  built('lakme-salon', 'Lakmé Salon', 'salon'),
  built('karamel-salon', 'Karamel Salon', 'salon'),
  built('urban-gym', 'Urban Gym', 'fitness')
];
// logos of clients we quote that are not on the "Trusted by" list: shown only on their own quotation
const CLIENTS_ONLY = [built('palmonas', 'Palmonas', 'jewellery'), built('palmonas', 'Palmonas Jewellery', 'jewellery'),
  built('naturally-yours', 'Naturally Yours Salon', 'salon')];

/**
 * The client's own logo, when we hold it: the quotation's business must carry exactly that name and be of that industry, so that another
 * business with a similar name never gets it.
 */
export const knownClientLogo = (business: string, trade: string): string | null => {
  const key = (s: string) => s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
  return [...BUILT_IN, ...CLIENTS_ONLY].find(b => (b.trades as string[]).includes(trade) && key(b.name) === key(business))?.logo ?? null;
};

export const builtInBrands = (trade: string): TrustedBrand[] =>
  BUILT_IN.filter(b => (b.trades as string[]).includes(trade)).map(({ id, name, logo }) => ({ id, name, logo }));
