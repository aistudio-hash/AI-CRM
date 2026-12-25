import type { LeadPitches, LeadPitchInput, LeadPriceInput, LeadPricePreview, LeadPriceVersions } from '../../../shared/leadPricing';
import { api } from './client';

/** Pitch records and price versions of a lead (migration 20270623000100). The database decides who may read and write, and every number. */
const base = (leadId: string) => `/pipeline/leads/${encodeURIComponent(leadId)}`;
export const leadPricingApi = {
  pitches: (leadId: string) => api.get<LeadPitches>(`${base(leadId)}/pitches`),
  addPitch: (leadId: string, input: LeadPitchInput) => api.post<LeadPitches>(`${base(leadId)}/pitches`, input),
  prices: (leadId: string) => api.get<LeadPriceVersions>(`${base(leadId)}/prices`),
  preview: (leadId: string, input: LeadPriceInput) => api.post<LeadPricePreview>(`${base(leadId)}/prices/preview`, input),
  savePrice: (leadId: string, input: LeadPriceInput) => api.post<LeadPriceVersions>(`${base(leadId)}/prices`, input)
};
