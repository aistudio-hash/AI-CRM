import type { BaDailyFacts, BaDemoReport, BaDemoReports, CrocReportFile, DemoMeeting, DemoMeetingDetail, DemoMeetingList, DemoNotesStatus } from '../../../shared/contracts';
import type { DemoNotesContent, DemoReportGroup } from '../../../shared/validation';
import { api } from './client';

export interface DemoReportsFilter { from: string; to: string; departmentId?: string; associateId?: string; client?: string }

/** The meeting notes of the Business Associates' demos and their reports (20270608000100, 20270702000100). Who may read or change them is decided by the database. */
export const demoNotesApi = {
  list: (q: { status?: DemoNotesStatus; search?: string; page?: number; pageSize?: number } = {}) => api.get<DemoMeetingList>('/demo-notes', { ...q }),
  get: (demoId: string) => api.get<DemoMeetingDetail>(`/demo-notes/${demoId}`),
  save: (demoId: string, content: DemoNotesContent | null) => api.patch<DemoMeetingDetail>(`/demo-notes/${demoId}`, { content }),
  sync: (demoId: string) => api.post<DemoMeetingDetail>(`/demo-notes/${demoId}/sync`),
  dailyDraft: (date: string) => api.get<BaDailyFacts | null>('/demo-notes/daily-draft', { date }),
  /** The caller's own demo report, always live (20270612000100), and the demos stored with a submitted daily report. */
  myReport: (from: string, to: string) => api.get<BaDemoReport>('/demo-notes/my-report', { from, to }),
  myReportPdf: (from: string, to: string) => api.get<CrocReportFile>('/demo-notes/my-report/pdf', { from, to }),
  /** (20270612000100) every Business Associate the caller may see, live */
  reports: (q: DemoReportsFilter & { limit?: number; offset?: number }) => api.get<BaDemoReports>('/demo-notes/reports', { ...q }),
  reportsPdf: (q: DemoReportsFilter, group: DemoReportGroup) => api.get<CrocReportFile>('/demo-notes/reports/pdf', { ...q, group }),
  report: (reportId: string) => api.get<BaDemoReport | null>(`/demo-notes/submitted/${reportId}`),
  reportPdf: (reportId: string) => api.get<CrocReportFile>(`/demo-notes/submitted/${reportId}/pdf`),
  forReport: (reportId: string) => api.get<DemoMeeting[]>(`/demo-notes/report/${reportId}`)
};
