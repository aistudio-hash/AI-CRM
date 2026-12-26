import type { MeetActivity, MeetFinishResult, MeetSessionDetail } from '../../../shared/contracts';
import { api } from './client';

export interface MeetActivityQuery { from?: string; to?: string; client?: string; business?: string; meetingStatus?: string; summaryStatus?: string; language?: string; page?: number; pageSize?: number }
/** Amuwa Meeting Assistant (20270624000100). A Business Associate reaches only their own meetings; the database decides. */
export const meetAssistantApi = {
  connect: () => api.post<{ key: string; profileId: string; name: string; expiresAt: string }>('/meeting-assistant/device', {}),
  disconnect: () => api.delete<{ revoked: number }>('/meeting-assistant/device'),
  join: (demoId: string) => api.post<{ sessionId: string }>('/meeting-assistant/join', { demoId }),
  activity: (q: MeetActivityQuery) => api.get<MeetActivity>('/meeting-assistant/activity', { ...q }),
  session: (id: string) => api.get<MeetSessionDetail>(`/meeting-assistant/sessions/${id}`),
  retry: (id: string) => api.post<MeetFinishResult>(`/meeting-assistant/sessions/${id}/retry`, {})
};
