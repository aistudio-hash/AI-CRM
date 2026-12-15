import type { BugBoard, BugReportAccess, BugReportFile, BugReportPage, BugReportRecord, BugReportSendResult, DevBug, DevBugAccess, DevBugList, DevBugProject, DevBugRow, DevBugSlaSettings, DevBugStatus, DevTeamMember } from '../../../shared/contracts';
import type { BugDuplicateInput, BugSlaSettingsInput, BugTaskCreateInput, BugTaskLinkInput, BugTriageInput } from '../../../shared/validation';
import { api } from './client';

/** The optional details of a ticket (20270414000600). */
export interface TicketDetails {
  projectId?: string | null; module?: string | null; affectedUrl?: string | null; expectedBehaviour?: string | null; actualBehaviour?: string | null;
  businessImpact?: string | null; device?: string | null; browser?: string | null; os?: string | null; environment?: string | null; extraNotes?: string | null;
}

/** Bugs for the Developers team (migration 20270122000300). Files use the issue upload / download routes (employeeCasesApi). */
export const bugsApi = {
  access: () => api.get<DevBugAccess>('/bugs/access'),
  // an issue to the Developer Team (20270128000200: with its category, priority and, for HR, the affected department / employee)
  submit: (b: { title: string; description: string; steps?: string | null; attachmentIds: string[]; clientRequestId: string; category?: string; priority?: string;
    affectedDepartmentId?: string | null; affectedEmployeeId?: string | null } & TicketDetails) => api.post<DevBug>('/bugs', b),
  /** 20270414000600: the applications a ticket may be about; null on an older database (the form then hides the details) */
  projects: () => api.get<DevBugProject[] | null>('/bugs/projects'),
  /** 20270414000600: triage and duplicates (the developer team's lead; the database checks it) */
  triage: (id: string, t: BugTriageInput) => api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/triage`, t),
  markDuplicate: (id: string, d: BugDuplicateInput) => api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/duplicate`, d),
  /** 20270414000700: the tasks that do the work (developers; the database checks the task may be opened, and AI Studio's rules for a new task) */
  linkTask: (id: string, l: BugTaskLinkInput) => api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/tasks`, l),
  unlinkTask: (id: string, taskId: string) => api.delete<DevBug>(`/bugs/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`),
  createTask: (id: string, t: BugTaskCreateInput) => api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/tasks/new`, t),
  /** 20270414000800: the reply targets (developers and the Managing Director; null for anyone else and before the migration) */
  slaSettings: () => api.get<DevBugSlaSettings | null>('/bugs/sla'),
  saveSlaSettings: (p: BugSlaSettingsInput) => api.patch<DevBugSlaSettings>('/bugs/sla', p),
  mine: (q: { status?: string; search?: string } = {}) => api.get<DevBugRow[]>('/bugs/mine', Object.fromEntries(Object.entries(q).filter(([, v]) => v)) as Record<string, string>),
  followUp: (id: string, message: string, attachmentIds: string[] = []) => api.post<DevBug>(`/bugs/mine/${encodeURIComponent(id)}/follow-up`, { message, attachmentIds }),
  reply: (id: string, message: string, requestInfo = false) => api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/reply`, { message, requestInfo }),
  myDetail: (id: string) => api.get<DevBug>(`/bugs/mine/${encodeURIComponent(id)}`),
  list: (q: { status?: string; assignee?: string; search?: string; page?: number; pageSize?: number }) => api.get<DevBugList>('/bugs', q),
  detail: (id: string) => api.get<DevBug>(`/bugs/${encodeURIComponent(id)}`),
  assign: (id: string, developerId: string | null) => api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/assign`, { developerId }),
  setStatus: (id: string, status: DevBugStatus, note?: string | null, expectedVersion?: number) =>
    api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/status`, { status, note: note || null, ...(expectedVersion ? { expectedVersion } : {}) }),
  addUpdate: (id: string, b: { work: string; status?: DevBugStatus; progress?: number; notes?: string | null; expectedVersion?: number; clientRequestId?: string }) =>
    api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/updates`, b),
  comment: (id: string, note: string) => api.post<DevBug>(`/bugs/${encodeURIComponent(id)}/comment`, { note }),
  team: () => api.get<DevTeamMember[]>('/bugs/team'),
  setTeam: (profileId: string, member: boolean, lead?: boolean) => api.post<DevTeamMember[]>('/bugs/team', { profileId, member, ...(lead === undefined ? {} : { lead }) }),
  /** 20270504000100: the simple Bugs table (every bug with its description), Delete bug, Export PDF / Send to HR, and HR's Bugs (read only) */
  board: () => api.get<BugBoard>('/bugs/board'),
  remove: (id: string) => api.delete<{ id: string; reference: string; deleted: boolean }>(`/bugs/${encodeURIComponent(id)}`),
  reportAccess: () => api.get<BugReportAccess>('/bugs/report/access'),
  reportPdf: () => api.get<BugReportFile>('/bugs/report/pdf'),
  reportSend: (requestId: string) => api.post<BugReportSendResult>('/bugs/report/send', { requestId }),
  reports: (q: { q?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}) =>
    api.get<BugReportPage>('/bugs/reports', Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string>),
  reportFile: (id: string, action: 'VIEW' | 'DOWNLOAD') => api.get<BugReportFile & { report: BugReportRecord }>(`/bugs/reports/${encodeURIComponent(id)}/file`, { action })
};
