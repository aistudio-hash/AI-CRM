import type { HrDailyReportLevel, HrDailyReportsPage } from '../../../shared/contracts';
import { api } from './client';

/** HR > Daily Reports (20270509000100): the submitted daily reports of the Sales or Support people. The database decides who is HR. */
export interface HrDailyReportsFilter { division: 'SALES' | 'SUPPORT'; departmentId?: string; from: string; to: string; designation?: HrDailyReportLevel; employeeId?: string; page: number; pageSize: number }
export const hrDailyReportsApi = {
  list: (f: HrDailyReportsFilter) => api.get<HrDailyReportsPage>('/hr/daily-reports', { ...f })
};
