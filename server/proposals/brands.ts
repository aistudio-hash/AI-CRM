import type { SupabaseClient } from '@supabase/supabase-js';
import type { TrustedBrand } from '../../shared/contracts.js';
import { isOwnBrand } from '../../shared/brands.js';

/**
 * The brands a quotation page shows for one industry: what the database has switched on, without the client's own. Undefined on a database that has no
 * brand list yet (the page then shows its built-in logos); any other failure shows none, never the built-in list instead.
 */
export async function shownBrands(db: SupabaseClient, trade: string, business: string | null | undefined): Promise<TrustedBrand[] | undefined> {
  const { data, error } = await db.rpc('proposal_brands', { p_trade: trade });
  if (error) {
    if (['PGRST202', '42883', '42P01'].includes(error.code)) return undefined;
    console.error('[proposal] the trusted brands could not be read', { code: error.code });
    return [];
  }
  return ((data ?? []) as TrustedBrand[]).filter(b => !isOwnBrand(b.name, business));
}
