import type { FollowUpCloseInput, FollowUpInput, FollowUpList, LeadFollowUps } from '../../../shared/leadFollowUps';
import { api } from './client';

/** The follow-ups of a lead (migration 20270711000100). The database decides who may read, plan and close. */
const base = (leadId: string) => `/pipeline/leads/${encodeURIComponent(leadId)}/follow-ups`;
export const leadFollowUpsApi = {
  get: (leadId: string) => api.get<LeadFollowUps>(base(leadId)),
  add: (leadId: string, input: FollowUpInput) => api.post<LeadFollowUps>(base(leadId), input),
  update: (leadId: string, id: string, input: Partial<FollowUpInput>) => api.patch<LeadFollowUps>(`${base(leadId)}/${id}`, input),
  close: (leadId: string, id: string, input: FollowUpCloseInput) => api.post<LeadFollowUps>(`${base(leadId)}/${id}/close`, input),
  cancel: (leadId: string, id: string, reason?: string) => api.post<LeadFollowUps>(`${base(leadId)}/${id}/cancel`, { reason: reason || undefined }),
  list: (q: Record<string, string | number | undefined>) => api.get<FollowUpList>('/pipeline/follow-ups', q)
};
