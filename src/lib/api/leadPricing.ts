import type { LeadPriceInput, LeadPricePreview, LeadPriceVersions } from '../../../shared/leadPricing';
import { api } from './client';

/** Price versions of a lead (migration 20270708000100). The database decides who may read and write, and every number. */
const base = (leadId: string) => `/pipeline/leads/${encodeURIComponent(leadId)}`;
export const leadPricingApi = {
  prices: (leadId: string) => api.get<LeadPriceVersions>(`${base(leadId)}/prices`),
  preview: (leadId: string, input: LeadPriceInput) => api.post<LeadPricePreview>(`${base(leadId)}/prices/preview`, input),
  savePrice: (leadId: string, input: LeadPriceInput) => api.post<LeadPriceVersions>(`${base(leadId)}/prices`, input)
};
