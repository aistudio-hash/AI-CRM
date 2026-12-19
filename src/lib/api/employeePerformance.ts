import type { CrocReportFile, PerfOptions, PerfReport } from '../../../shared/contracts';
import type { PerfDesignation } from '../../../shared/performanceMetrics';
import { api } from './client';

/** Employee Performance reports (20270507000100). Who may see whom is decided by the database from the login. */
/** reportAs (20270526000100): the job role one chosen employee is reported as, for this report only */
export interface PerfFilter { from: string; to: string; departmentId?: string; designation?: PerfDesignation; profileId?: string; reportAs?: PerfDesignation }
export type PerfPdfScope = 'INDIVIDUAL' | 'DESIGNATION' | 'DEPARTMENT';

export const perfApi = {
  access: () => api.get<{ hr: boolean }>('/employee-performance/access'),
  options: () => api.get<PerfOptions>('/employee-performance/options'),
  report: (f: PerfFilter) => api.get<PerfReport>('/employee-performance/report', { ...f }),
  pdf: (scope: PerfPdfScope, f: PerfFilter) => api.get<CrocReportFile>('/employee-performance/pdf', { scope, ...f })
};
