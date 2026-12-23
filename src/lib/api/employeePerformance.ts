import type { CrocReportFile, PerfDaily, PerfOptions, PerfReport } from '../../../shared/contracts';
import type { PerfDesignation } from '../../../shared/performanceMetrics';
import { api } from './client';

/** Employee Performance reports (20270507000100). Who may see whom is decided by the database from the login. */
/** reportAs (20270526000100): the job role one chosen employee is reported as, for this report only */
export interface PerfFilter { from: string; to: string; departmentId?: string; designation?: PerfDesignation; profileId?: string; teamId?: string; reportAs?: PerfDesignation }
export type PerfPdfScope = 'INDIVIDUAL' | 'DESIGNATION' | 'TEAM' | 'DEPARTMENT';

export const perfApi = {
  access: () => api.get<{ hr: boolean }>('/employee-performance/access'),
  options: () => api.get<PerfOptions>('/employee-performance/options'),
  report: (f: PerfFilter) => api.get<PerfReport>('/employee-performance/report', { ...f }),
  /** one employee date by date (the Weekly report): the metrics of their job role for each day, and the whole period */
  daily: (f: { from: string; to: string; profileId: string; reportAs?: PerfDesignation }) => api.get<PerfDaily>('/employee-performance/daily', { ...f }),
  /** layout 'weekly': the individual PDF date by date on one landscape page */
  pdf: (scope: PerfPdfScope, f: PerfFilter, layout?: 'weekly') => api.get<CrocReportFile>('/employee-performance/pdf', { scope, ...f, ...(layout ? { layout } : {}) })
};
