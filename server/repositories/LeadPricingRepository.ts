import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeadPitches, LeadPitchInput, LeadPriceInput, LeadPricePreview, LeadPriceVersions } from '../../shared/leadPricing.js';
import { unwrap } from './base.js';

/** Pitch records and price versions of a lead (20270621000100): every call is a database function that checks the caller. */
export class LeadPricingRepository {
  constructor(private readonly db: SupabaseClient) {}
  async pitches(leadId: string): Promise<LeadPitches> {
    return unwrap(await this.db.rpc('lead_pitches_get', { p_lead: leadId })) as LeadPitches;
  }
  async addPitch(leadId: string, input: LeadPitchInput): Promise<void> {
    unwrap(await this.db.rpc('lead_pitch_add', { p_lead: leadId, p: input }));
  }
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
