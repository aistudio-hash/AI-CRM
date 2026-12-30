import type { SupabaseClient } from '@supabase/supabase-js';
import type { FollowUpList, LeadFollowUps } from '../../shared/leadFollowUps.js';
import { unwrap } from './base.js';

/** The follow-ups of a lead (20270711000100): every call is a database function that checks the caller. */
export class LeadFollowUpRepository {
  constructor(private readonly db: SupabaseClient) {}
  async get(leadId: string): Promise<LeadFollowUps> {
    return unwrap(await this.db.rpc('lead_follow_ups_get', { p_lead: leadId })) as LeadFollowUps;
  }
  async save(leadId: string, id: string | null, input: unknown): Promise<void> {
    unwrap(await this.db.rpc('lead_follow_up_save', { p_lead: leadId, p_id: id, p: input }));
  }
  async close(leadId: string, id: string, input: unknown): Promise<void> {
    unwrap(await this.db.rpc('lead_follow_up_close', { p_lead: leadId, p_id: id, p: input }));
  }
  async cancel(leadId: string, id: string, reason: string | null): Promise<void> {
    unwrap(await this.db.rpc('lead_follow_up_cancel', { p_lead: leadId, p_id: id, p_reason: reason }));
  }
  async list(filters: Record<string, unknown>, page: number, pageSize: number): Promise<FollowUpList> {
    return unwrap(await this.db.rpc('lead_follow_ups_list', { p: filters, p_page: page, p_page_size: pageSize })) as FollowUpList;
  }
}
