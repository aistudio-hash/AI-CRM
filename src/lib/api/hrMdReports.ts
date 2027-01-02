import type { HrMdReport, HrMdReportAccess, HrMdReportList, HrMdReportTicket } from '../../../shared/hrMdReports';
import { api } from './client';

/** HR's reports to the Super Admin (20270719000100). */
export const hrMdReportsApi = {
  access: () => api.get<HrMdReportAccess>('/hr/md-reports/access'),
  list: (page = 1) => api.get<HrMdReportList>('/hr/md-reports', { page: String(page) }),
  beginUpload: (body: { title: string; note: string | null; fileName: string; mimeType: string; sizeBytes: number }) => api.post<HrMdReportTicket>('/hr/md-reports/upload', body),
  completeUpload: (id: string) => api.post<HrMdReport>(`/hr/md-reports/${id}/complete`, {}),
  abortUpload: (id: string) => api.post<null>(`/hr/md-reports/${id}/abort`, {}),
  sendLink: (body: { title: string; note: string | null; url: string }) => api.post<HrMdReport>('/hr/md-reports/link', body),
  update: (id: string, body: { title: string; note: string | null; url?: string }) => api.patch<HrMdReport>(`/hr/md-reports/${id}`, body),
  beginReplace: (id: string, body: { title: string; note: string | null; fileName: string; mimeType: string; sizeBytes: number }) => api.post<HrMdReportTicket>(`/hr/md-reports/${id}/replace`, body),
  /** A POST because the Super Admin opening a report marks it as seen. */
  open: (id: string, action: 'view' | 'download') => api.post<{ url: string }>(`/hr/md-reports/${id}/open`, { action })
};
