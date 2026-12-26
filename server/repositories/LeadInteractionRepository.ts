import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeadInteractionInput, LeadInteractions } from '../../shared/leadInteraction.js';
import { unwrap } from './base.js';

/** Contact history of a lead (20270622000100): both calls are database functions that check the caller. */
export class LeadInteractionRepository {
  constructor(private readonly db: SupabaseClient) {}
  async get(leadId: string): Promise<LeadInteractions> {
    return unwrap(await this.db.rpc('lead_interactions_get', { p_lead: leadId })) as LeadInteractions;
  }
  async add(leadId: string, input: LeadInteractionInput): Promise<void> {
    unwrap(await this.db.rpc('lead_interaction_add', { p_lead: leadId, p: input }));
  }
}
