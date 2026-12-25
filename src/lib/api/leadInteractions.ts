import type { LeadInteractionInput, LeadInteractions } from '../../../shared/leadInteraction';
import { api } from './client';

/** Contact history of a lead (migration 20270620000100). The database decides who may read and log. */
export const leadInteractionsApi = {
  get: (leadId: string) => api.get<LeadInteractions>(`/pipeline/leads/${encodeURIComponent(leadId)}/interactions`),
  add: (leadId: string, input: LeadInteractionInput) => api.post<LeadInteractions>(`/pipeline/leads/${encodeURIComponent(leadId)}/interactions`, input)
};
