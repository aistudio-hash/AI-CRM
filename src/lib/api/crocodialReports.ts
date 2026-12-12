import type {
  CrocReport, CrocReportAccess, CrocReportDesignationFilter, CrocReportDivision, CrocReportFile, CrocReportFilterChoices, CrocReportOptions, CrocReportSubmitResult,
  CrocSubmittedReport, CrocSubmittedReportPage
} from '../../../shared/contracts';
import { api } from './client';

/** Crocodial activity reports (20270502000100). Who may call what is decided by the database from the login. */
export interface CrocReportFilter {
  from: string; to: string;
  departmentId?: string; division?: CrocReportDivision; designation?: CrocReportDesignationFilter; profileId?: string;
}
export interface CrocReportsListFilter {
  departmentId?: string; division?: CrocReportDivision; submittedBy?: string; from?: string; to?: string; q?: string; mine?: boolean; page?: number; pageSize?: number;
}

export const crocReportApi = {
  access: () => api.get<CrocReportAccess>('/crocodial/report/access'),
  options: () => api.get<CrocReportOptions>('/crocodial/report/options'),
  preview: (f: CrocReportFilter) => api.get<CrocReport>('/crocodial/report/preview', { ...f }),
  exportPdf: (f: CrocReportFilter) => api.get<CrocReportFile>('/crocodial/report/pdf', { ...f }),
  submit: (f: CrocReportFilter & { preset?: string; requestId: string }) => api.post<CrocReportSubmitResult>('/crocodial/report/submit', { ...f }),
  list: ({ mine, ...f }: CrocReportsListFilter = {}) => api.get<CrocSubmittedReportPage>('/crocodial/reports', { ...f, ...(mine ? { mine: 'true' } : {}) }),
  filters: () => api.get<CrocReportFilterChoices>('/crocodial/reports/filters'),
  file: (id: string, action: 'VIEW' | 'DOWNLOAD') => api.get<CrocReportFile & { report: CrocSubmittedReport }>(`/crocodial/reports/${id}/file`, { action })
};
