import type { MeetingSummaryFull, BaMeetingSummaryList } from '../../../shared/contracts';
import type { MeetingSummaryResult, SummaryLanguage } from '../../../shared/meetingSummary/types';
import type { MeetingSummaryUpdate } from '../../../shared/validation';
import { api } from './client';

export interface MeetingSummaryDraft { clientName: string | null; businessName: string | null; associateName: string | null; language: SummaryLanguage; transcript: string }
export interface MeetingSummarySave extends MeetingSummaryDraft { requestId: string; demoId: string | null; meetingAt: string; durationMinutes: number | null; editedSummary: string | null }

/** AI Meeting Summary: the CRM's own engine (20270623000100). A Business Associate reaches only their own records; the database decides. */
export const meetingSummariesApi = {
  generate: (d: MeetingSummaryDraft) => api.post<MeetingSummaryResult>('/meeting-summaries/generate', d),
  list: (q: { search?: string; page?: number; pageSize?: number } = {}) => api.get<BaMeetingSummaryList>('/meeting-summaries', { ...q }),
  get: (id: string) => api.get<MeetingSummaryFull>(`/meeting-summaries/${id}`),
  create: (d: MeetingSummarySave) => api.post<MeetingSummaryFull>('/meeting-summaries', d),
  regenerate: (id: string, language?: SummaryLanguage) => api.post<MeetingSummaryFull>(`/meeting-summaries/${id}/regenerate`, language ? { language } : {}),
  update: (id: string, p: MeetingSummaryUpdate) => api.patch<MeetingSummaryFull>(`/meeting-summaries/${id}`, p)
};
