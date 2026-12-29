import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeadPriceInput, LeadPricePreview, LeadPriceVersions } from '../../shared/leadPricing.js';
import { unwrap } from './base.js';

/** Price versions of a lead (20270708000100): every call is a database function that checks the caller. */
export class LeadPricingRepository {
  constructor(private readonly db: SupabaseClient) {}
  async prices(leadId: string): Promise<LeadPriceVersions> {
    return unwrap(await this.db.rpc('lead_price_versions_get', { p_lead: leadId })) as LeadPriceVersions;
  }
  async preview(leadId: string, input: LeadPriceInput): Promise<LeadPricePreview> {
    return unwrap(await this.db.rpc('lead_price_version_add', { p_lead: leadId, p: input, p_save: false })) as LeadPricePreview;
  }
  async savePrice(leadId: string, input: LeadPriceInput): Promise<void> {
    unwrap(await this.db.rpc('lead_price_version_add', { p_lead: leadId, p: input, p_save: true }));
  }
}
