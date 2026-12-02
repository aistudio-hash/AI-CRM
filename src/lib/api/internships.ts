import type { InternManager, InternshipDetail, InternshipList, InternshipRow, InternTypeResult, EmploymentType, TeamMemberList } from '../../../shared/internships';
import { api } from './client';

export interface InternshipFilter {
  departmentId?: string; internshipStatus?: string; reviewStatus?: string; joiningFrom?: string; joiningTo?: string; dueFrom?: string; dueTo?: string; q?: string;
}

export interface TeamMemberFilter { q?: string; departmentId?: string; memberType?: 'INTERN' | 'EMPLOYEE'; page?: number; pageSize?: number }

/** Intern management (20270320000100): every call is checked by the database (the HR members named for it only). */
export const internshipsApi = {
  access: () => api.get<{ allowed: boolean }>('/hr/internships/access'),
  list: (f: InternshipFilter = {}) => api.get<InternshipList>('/hr/internships', { ...f }),
  detail: (key: string) => api.get<InternshipDetail>(`/hr/internships/${encodeURIComponent(key)}`),
  setType: (employeeKey: string, type: EmploymentType) => api.post<InternTypeResult>('/hr/internships/type', { employeeKey, type }),
  setDates: (employeeKey: string, joiningDate: string, dueDate?: string, reason?: string) =>
    api.post<InternshipRow>('/hr/internships/dates', { employeeKey, joiningDate, ...(dueDate ? { dueDate } : {}), ...(reason ? { reason } : {}) }),
  extend: (key: string, newDueDate: string, reason: string) => api.post<InternshipRow>(`/hr/internships/${encodeURIComponent(key)}/extend`, { newDueDate, reason }),
  review: (key: string, reviewStatus: 'PENDING' | 'REVIEWED', notes?: string) =>
    api.post<InternshipRow>(`/hr/internships/${encodeURIComponent(key)}/review`, { reviewStatus, ...(notes !== undefined ? { notes } : {}) }),
  complete: (key: string, notes?: string) => api.post<InternshipRow>(`/hr/internships/${encodeURIComponent(key)}/complete`, notes ? { notes } : {}),
  // Team Members and Confirm (20270324000100)
  teamMembers: (f: TeamMemberFilter = {}) => api.get<TeamMemberList>('/hr/team-members', { ...f }),
  confirm: (key: string, notes?: string) => api.post<InternshipRow>(`/hr/internships/${encodeURIComponent(key)}/confirm`, notes ? { notes } : {}),
  retryEmail: (key: string) => api.post<InternshipRow>(`/hr/internships/${encodeURIComponent(key)}/retry-email`, {}),
  managers: () => api.get<InternManager[]>('/hr/internships/managers'),
  setManager: (profileId: string, allowed: boolean) => api.post<InternManager[]>('/hr/internships/managers', { profileId, allowed })
};
