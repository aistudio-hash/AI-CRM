import type { BaDailyFacts, BaDemoReport, CrocReportFile, DemoMeeting, DemoMeetingDetail, DemoMeetingList, DemoNotesStatus, PerfDemoReports } from '../../../shared/contracts';
import type { DemoNotesContent } from '../../../shared/validation';
import { api } from './client';

/** Gemini's meeting notes of the Business Associates' demos (20270608000100). Who may read or change them is decided by the database. */
export const demoNotesApi = {
  list: (q: { status?: DemoNotesStatus; search?: string; page?: number; pageSize?: number } = {}) => api.get<DemoMeetingList>('/demo-notes', { ...q }),
  get: (demoId: string) => api.get<DemoMeetingDetail>(`/demo-notes/${demoId}`),
  save: (demoId: string, content: DemoNotesContent | null) => api.patch<DemoMeetingDetail>(`/demo-notes/${demoId}`, { content }),
  sync: (demoId: string) => api.post<DemoMeetingDetail>(`/demo-notes/${demoId}/sync`),
  dailyDraft: (date: string) => api.get<BaDailyFacts | null>('/demo-notes/daily-draft', { date }),
  /** The Daily Demo Report (20270611000100): the caller's own, and the submitted ones they may read. */
  myReport: (from: string, to: string) => api.get<BaDemoReport>('/demo-notes/my-report', { from, to }),
  myReportPdf: (from: string, to: string) => api.get<CrocReportFile>('/demo-notes/my-report/pdf', { from, to }),
  submitted: (q: { from: string; to: string; departmentId?: string; profileId?: string }) => api.get<PerfDemoReports>('/demo-notes/submitted', { ...q }),
  report: (reportId: string) => api.get<BaDemoReport | null>(`/demo-notes/submitted/${reportId}`),
  reportPdf: (reportId: string) => api.get<CrocReportFile>(`/demo-notes/submitted/${reportId}/pdf`),
  forReport: (reportId: string) => api.get<DemoMeeting[]>(`/demo-notes/report/${reportId}`)
};
