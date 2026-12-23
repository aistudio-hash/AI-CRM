import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import type { Paginated, SalesMotivationMe, SalesMotivationNotice, SalesMotivationPointRow } from '../../shared/contracts.js';
import { fromDatabaseError } from '../http/errors.js';

/** Before migration 20270609000200 is run the database has no such function: the screen then simply has nothing to show. */
const missingFunction = (e: PostgrestError | null): boolean => !!e && (e.code === 'PGRST202' || e.code === '42883' || /Could not find the function|does not exist/i.test(e.message));

/** Every call is made as the signed-in person and answers for that person only: no function takes a profile id. */
export class SalesMotivationRepository {
  constructor(private readonly db: SupabaseClient) {}

  async me(): Promise<SalesMotivationMe> {
    const { data, error } = await this.db.rpc('sales_motivation_me');
    if (missingFunction(error)) return { eligible: false, enabled: false, role: null };
    if (error) throw fromDatabaseError(error);
    return data as SalesMotivationMe;
  }

  async notices(filter: string, page: number, pageSize: number): Promise<Paginated<SalesMotivationNotice>> {
    const { data, error } = await this.db.rpc('sales_motivation_notices', { p_filter: filter, p_page: page, p_page_size: pageSize });
    if (missingFunction(error)) return { items: [], page, pageSize, total: 0 };
    if (error) throw fromDatabaseError(error);
    return data as Paginated<SalesMotivationNotice>;
  }

  async markRead(id: string | null): Promise<number> {
    const { data, error } = await this.db.rpc('sales_motivation_mark_read', { p_id: id });
    if (missingFunction(error)) return 0;
    if (error) throw fromDatabaseError(error);
    return Number(data) || 0;
  }

  async points(page: number, pageSize: number): Promise<Paginated<SalesMotivationPointRow>> {
    const { data, error } = await this.db.rpc('sales_motivation_points_history', { p_page: page, p_page_size: pageSize });
    if (missingFunction(error)) return { items: [], page, pageSize, total: 0 };
    if (error) throw fromDatabaseError(error);
    return data as Paginated<SalesMotivationPointRow>;
  }
}
