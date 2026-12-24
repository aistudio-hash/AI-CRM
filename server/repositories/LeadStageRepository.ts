import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeadStageInfo } from '../../shared/leadStage.js';
import { unwrap } from './base.js';

/** The 11-stage Sales pipeline (20270617000100): both calls are database functions that check the caller. */
export class LeadStageRepository {
  constructor(private readonly db: SupabaseClient) {}
  async get(leadId: string): Promise<LeadStageInfo> {
    return unwrap(await this.db.rpc('lead_sales_stage_get', { p_lead: leadId })) as LeadStageInfo;
  }
  async set(leadId: string, stage: string, reason: string | null): Promise<void> {
    unwrap(await this.db.rpc('set_lead_sales_stage', { p_lead: leadId, p_stage: stage, p_reason: reason }));
  }
}
