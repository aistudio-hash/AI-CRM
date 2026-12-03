import type { DswAccess, DswForward, DswForwardPage, DswForwardResult, DswHrRecipients, DswReport, DswReportType, DswTarget, DswWeekly } from '../../../shared/contracts';
import { api } from './client';

/** Amuwa Design Studio weekly reports (20270327000100). Who may call what is decided by the database from the login. */
export interface DswForwardsFilter { from?: string; to?: string; type?: DswReportType; reviewStatus?: 'PENDING' | 'REVIEWED'; departmentId?: string; page?: number; pageSize?: number }
export interface PdfFile { fileName: string; contentBase64: string }

export const dswApi = {
  access: () => api.get<DswAccess>('/design-studio/weekly/access'),
  weekly: (from: string, to: string) => api.get<DswWeekly>('/design-studio/weekly', { from, to }),
  report: (type: DswReportType, from: string, to: string, subjectId?: string | null) =>
    api.get<DswReport>('/design-studio/weekly/report', { type, from, to, ...(subjectId ? { subjectId } : {}) }),
  reportPdf: (type: DswReportType, from: string, to: string, subjectId?: string | null) =>
    api.get<PdfFile>('/design-studio/weekly/report/pdf', { type, from, to, ...(subjectId ? { subjectId } : {}) }),
  forward: (body: { type: DswReportType; subjectId?: string | null; from: string; to: string; targets: DswTarget[]; requestId: string }) =>
    api.post<DswForwardResult>('/design-studio/weekly/forwards', body),
  forwards: (f: DswForwardsFilter = {}) => api.get<DswForwardPage>('/design-studio/weekly/forwards', { ...f }),
  forward1: (id: string) => api.get<DswForward>(`/design-studio/weekly/forwards/${id}`),
  forwardPdf: (id: string) => api.get<PdfFile>(`/design-studio/weekly/forwards/${id}/pdf`),
  review: (id: string, remarks: string | null, reviewed: boolean) => api.post<DswForward>(`/design-studio/weekly/forwards/${id}/review`, { remarks, reviewed }),
  hrRecipients: () => api.get<DswHrRecipients>('/design-studio/weekly/hr-recipients'),
  setHrRecipient: (profileId: string, allowed: boolean) => api.post<DswHrRecipients>('/design-studio/weekly/hr-recipients', { profileId, allowed })
};

/** Saves a PDF the server drew (base64) as a file. */
export function savePdf(f: PdfFile) {
  const bytes = Uint8Array.from(atob(f.contentBase64), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = f.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
