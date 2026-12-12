import type { SupabaseClient } from '@supabase/supabase-js';
import type { SupportMappingOverview, SupportMappingPreview } from '../../shared/contracts.js';
import { unwrap } from './base.js';

/** The Support allocation functions of the database, called with the signed-in user's own login (only the Super Admin passes the database's check). */
export class SupportAllocationRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  overview() { return this.rpc<SupportMappingOverview>('support_mapping_overview'); }
  preview(sales: string, support: string | null, from: string | null) {
    return this.rpc<SupportMappingPreview>('support_mapping_preview', { p_sales: sales, p_support: support, p_from: from });
  }
  /** (20270429000100) saves a new version of the mapping; the database writes the audit entry */
  save(sales: string, support: string | null, reason: string, from: string | null) {
    return this.rpc<{ unchanged: boolean; cancelled_pending: number }>('set_support_mapping', { p_sales: sales, p_support: support, p_reason: reason, p_from: from });
  }
}
