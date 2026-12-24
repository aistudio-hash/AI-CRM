import type { LeadStageInfo, SalesStage } from '../../../shared/leadStage';
import { api } from './client';

/** The 11-stage Sales pipeline (migration 20270617000100). The database decides who may move a lead and refuses WON by hand. */
export const leadStageApi = {
  get: (leadId: string) => api.get<LeadStageInfo>(`/pipeline/leads/${encodeURIComponent(leadId)}/stage`),
  set: (leadId: string, stage: SalesStage, reason?: string) => api.post<LeadStageInfo>(`/pipeline/leads/${encodeURIComponent(leadId)}/stage`, reason ? { stage, reason } : { stage })
};
