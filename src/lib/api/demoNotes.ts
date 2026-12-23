import type { BaDailyFacts, DemoMeeting, DemoMeetingDetail, DemoMeetingList, DemoNotesStatus } from '../../../shared/contracts';
import type { DemoNotesContent } from '../../../shared/validation';
import { api } from './client';

/** Gemini's meeting notes of the Business Associates' demos (20270608000100). Who may read or change them is decided by the database. */
export const demoNotesApi = {
  list: (q: { status?: DemoNotesStatus; search?: string; page?: number; pageSize?: number } = {}) => api.get<DemoMeetingList>('/demo-notes', { ...q }),
  get: (demoId: string) => api.get<DemoMeetingDetail>(`/demo-notes/${demoId}`),
  save: (demoId: string, content: DemoNotesContent | null) => api.patch<DemoMeetingDetail>(`/demo-notes/${demoId}`, { content }),
  sync: (demoId: string) => api.post<DemoMeetingDetail>(`/demo-notes/${demoId}/sync`),
  dailyDraft: (date: string) => api.get<BaDailyFacts | null>('/demo-notes/daily-draft', { date }),
  forReport: (reportId: string) => api.get<DemoMeeting[]>(`/demo-notes/report/${reportId}`)
};
