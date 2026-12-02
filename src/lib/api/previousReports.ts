import type { PreviousReportDetail, PreviousReportPage, PreviousReportSource } from '../../../shared/contracts';
import { api } from './client';

/** Previous Reports (20270326000100): the signed-in employee's own submitted daily reports. Who the report belongs to is decided by the database. */
export interface PreviousReportsFilter { from?: string; to?: string; status?: string; search?: string; page?: number; pageSize?: number }
export interface PreviousReportEdit { workCompleted: string; pendingWork: string | null; remarks: string | null; expectedRevision?: number }

const base = (source: PreviousReportSource) => (source === 'AI_STUDIO' ? '/ai-studio/previous-reports' : '/work-reports/previous');

export const previousReportsApi = {
  list: (source: PreviousReportSource, f: PreviousReportsFilter = {}) => api.get<PreviousReportPage>(base(source), { ...f }),
  get: (source: PreviousReportSource, id: string) => api.get<PreviousReportDetail>(`${base(source)}/${id}`),
  resubmit: (source: PreviousReportSource, id: string, body: PreviousReportEdit) => api.post<PreviousReportDetail>(`${base(source)}/${id}/resubmit`, body)
};
