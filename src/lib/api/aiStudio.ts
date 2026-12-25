import type { AiStudioScorecardPolicies, AiStudioScorecardPolicy, AiStudioScorecardPreview, AiStudioMyPerformance, AiStudioPerformanceAnswered,
  AiStudioCommandCentre, AiStudioAttentionPage, AiStudioAttentionKind, AiStudioProjectView, AiStudioPersonView, AiStudioLeaveRequest } from '../../../shared/contracts';
import type { AiStudioScorecardDraftInput, AiStudioPerformanceAnswerInput } from '../../../shared/validation';
import type {
  AiStudioTaskDeleteResult, AiStudioAssignees, AiStudioTaskCreated, AiStudioTaskTicket, AiStudioProjectDetailsSaved, AiStudioTypeRule, AiStudioBlocker, AiStudioChecklistItem, AiStudioTaskPersonChange, AiStudioTaskNoteSaved, AiStudioTaskLinked, AiStudioHandoverSaved, AiStudioKbLink, AiStudioPage, AiStudioLearningSummary, AiStudioLearning, AiStudioKbSaved, AiStudioLearningSaved, AiStudioArchived,
  AiStudioPlan, AiStudioMilestone, AiStudioSprint, AiStudioTaskPlan, AiStudioBoard, AiStudioCapacity, AiStudioTaskReviews, AiStudioTaskSignoff, AiStudioTaskTests, AiStudioTestTemplate, AiStudioTestTemplates,
  AiStudioTaskEvidence, AiStudioEvidenceUploadTicket, ClientDocumentUrl,
  AiStudioProjectReleases, AiStudioRelease,
  AiStudioDailyReportOptions,
  AiStudioHrAccess, AiStudioHrAssigned, AiStudioHrReview,
  AiStudioHrPerformance, AiStudioDailyReportPreview, AiStudioDeadlines, AiStudioHome, AiStudioOverview, AiStudioPerson, AiStudioProject, AiStudioReportContext, AiStudioReportDetail,
  AiStudioReportPage, AiStudioTask, AiStudioTaskDetail, AiStudioTaskPage, AiStudioTaskReportEntry, AiStudioWeeklyReport, AiStudioWeeklyStatus, AiStudioWeeklyWeek,
  AiStudioSummaryScope, AiStudioWorkSummaryPeriod
} from '../../../shared/contracts';
import type { AiStudioReleaseInput, AiStudioReleaseItemInput, AiStudioReleaseEventInput } from '../../../shared/validation';
import type { AiStudioProjectDetailsInput, AiStudioTaskDetailsInput, AiStudioTaskFieldsInput, AiStudioTaskMoveInput, AiStudioTaskCancelInput, AiStudioTaskRestoreInput, AiStudioTaskReassignInput, AiStudioTypeRuleInput,
  AiStudioBlockerRaiseInput, AiStudioTaskNoteInput, AiStudioHandoverInput, AiStudioKbLinkInput, AiStudioLearningInput, AiStudioTaskPersonInput, AiStudioTaskLinkInput,
  AiStudioMilestoneInput, AiStudioMilestoneStatusInput, AiStudioSprintInput, AiStudioSprintCloseInput, AiStudioTaskPlanInput, AiStudioBacklogAddInput,
  AiStudioReviewSubmitInput, AiStudioReviewDecisionInput, AiStudioQaDecisionInput, AiStudioCompletionRequestInput, AiStudioCompletionDecisionInput,
  AiStudioTestCaseAddInput, AiStudioTestCaseUpdateInput, AiStudioTestRunInput, AiStudioTestTemplateInput } from '../../../shared/validation';
import { api } from './client';

export interface AiStudioTaskForm extends AiStudioTaskFieldsInput { projectId: string; assigneeId: string; title: string; description?: string; priority: string; dueDate?: string; attachments?: string[]; clientRequestId?: string }
export interface AiStudioReportForm {
  projectId: string;
  taskId?: string | null;
  reportDate: string;
  workCompleted?: string;
  workInProgress?: string;
  pendingWork?: string;
  blockers?: string;
  remarks?: string;
  submit: boolean;
}
export interface AiStudioReportsFilter { view: 'mine' | 'team' | 'department'; projectId?: string; status?: string; leadId?: string; authorId?: string; from?: string; to?: string; page?: number; pageSize?: number; blockers?: 'true' | 'false'; crossTeam?: 'true' | 'false' }
/** The consolidated daily report (20270219000100): task ids and the person's own additional remarks only. */
export interface AiStudioDailyReportForm {
  reportDate: string;
  taskIds: string[];
  workCompleted?: string;
  pendingWork?: string;
  blockers?: string;
  tomorrowPlan?: string;
  remarks?: string;
  /** 20270302000100: the Daily Work Description (10-150 words to submit). */
  workDescription?: string;
  submit: boolean;
  expectedUpdateIds?: string[];
  /** 20270620000100: the new progress of the selected tasks, saved with the report */
  taskProgress?: { taskId: string; progress: number }[];
}
export interface AiStudioTasksFilter { scope: 'mine' | 'ongoing' | 'team'; projectId?: string; status?: string; assigneeId?: string; kind?: 'STANDARD' | 'CROSS_TEAM'; page?: number; pageSize?: number }

/** AI Studio: every call is checked again by the database for who is asking. */
export const aiStudioApi = {
  overview: () => api.get<AiStudioOverview>('/ai-studio/overview'),
  /** null on a database without migration 20270414000100 (show the Overview instead) */
  home: () => api.get<AiStudioHome | null>('/ai-studio/home'),
  people: () => api.get<AiStudioPerson[]>('/ai-studio/people'),
  assignLead: (memberIds: string[], leadId: string) => api.post<{ leadId: string; assigned: number; alreadyAssigned: number }>('/ai-studio/people/assign-lead', { memberIds, leadId }),
  setLead: (memberId: string, leadId: string) => api.post<{ memberId: string; leadId: string }>(`/ai-studio/people/${memberId}/lead`, { leadId }),
  projects: () => api.get<AiStudioProject[]>('/ai-studio/projects'),
  /** 20270508000200: the Super Admin's Leave Management list (every AI Studio leave request). */
  leaveList: (f: { search?: string; from?: string; to?: string; status?: string }) => api.get<{ items: AiStudioLeaveRequest[] }>('/ai-studio/leave', { ...f }),
  deadlines: () => api.get<AiStudioDeadlines>('/ai-studio/deadlines'),
  createProject: (p: { name: string; description?: string; deadlineAt?: string | null }) => api.post<Pick<AiStudioProject, 'id' | 'name' | 'description' | 'status' | 'createdAt' | 'deadlineAt'>>('/ai-studio/projects', p),
  updateProject: (id: string, p: { name: string; description?: string; status?: string; deadlineAt?: string | null }) => api.patch<Pick<AiStudioProject, 'id' | 'name' | 'description' | 'status' | 'createdAt' | 'deadlineAt'>>(`/ai-studio/projects/${id}`, p),
  assignProject: (id: string, profileId: string, assign: boolean) => api.post<{ projectId: string; profileId: string; assigned: boolean }>(`/ai-studio/projects/${id}/assign`, { profileId, assign }),
  tasks: (f: AiStudioTasksFilter) => api.get<AiStudioTaskPage>('/ai-studio/tasks', { ...f }),
  /** Who a task of this project can go to, grouped by team with their workload (cross-team for a Team Lead on the project). */
  assignees: (projectId: string) => api.get<AiStudioAssignees>(`/ai-studio/projects/${projectId}/assignees`),
  task: (id: string) => api.get<AiStudioTaskDetail>(`/ai-studio/tasks/${id}`),
  /** With the structured fields and a request key (20270414000200): the same key again returns the first task (duplicate: true). */
  assignTask: (t: AiStudioTaskForm) => api.post<AiStudioTaskCreated>('/ai-studio/tasks', t),
  /** 20270414000200: the structured fields, with the version the window loaded (a stale window is told: CONFLICT). */
  saveTaskDetails: (id: string, d: AiStudioTaskDetailsInput) => api.patch<AiStudioTask>(`/ai-studio/tasks/${id}/details`, d),
  /** 20270414000200: a task ID (CRM-0142) or uuid -> the task; null on an older database. */
  resolveTask: (ref: string) => api.get<{ id: string } | null>(`/ai-studio/tasks/resolve/${encodeURIComponent(ref)}`),
  /** 20270414000300: the next stage (the database decides who may), with the version and a request key. */
  moveTask: (id: string, m: AiStudioTaskMoveInput) => api.post<AiStudioTask & { duplicate?: boolean }>(`/ai-studio/tasks/${id}/move`, m),
  cancelTask: (id: string, c: AiStudioTaskCancelInput) => api.post<AiStudioTask & { duplicate?: boolean }>(`/ai-studio/tasks/${id}/cancel`, c),
  restoreTask: (id: string, r: AiStudioTaskRestoreInput) => api.post<AiStudioTask>(`/ai-studio/tasks/${id}/restore`, r),
  /** 20270414000300: to another person, with a reason. */
  reassignTask: (id: string, r: AiStudioTaskReassignInput) => api.post<AiStudioTask>(`/ai-studio/tasks/${id}/reassign`, r),
  /** 20270414000300: the rules per task type; null on an older database. */
  typeRules: () => api.get<AiStudioTypeRule[] | null>('/ai-studio/type-rules'),
  saveTypeRule: (type: string, r: AiStudioTypeRuleInput) => api.patch<AiStudioTypeRule>(`/ai-studio/type-rules/${type}`, r),
  /** 20270414000400: the people on a task (the Team Lead who gave it, the Department Head). */
  addTaskPerson: (id: string, p: AiStudioTaskPersonInput) => api.post<AiStudioTaskPersonChange>(`/ai-studio/tasks/${id}/people`, p),
  removeTaskPerson: (id: string, p: AiStudioTaskPersonInput) => api.delete<AiStudioTaskPersonChange>(`/ai-studio/tasks/${id}/people/${p.profileId}/${p.role}`),
  /** 20270414000400: the checklist (kept by the assignee and the Team Lead, ticked by the people on the task). */
  addChecklistItem: (id: string, text: string) => api.post<AiStudioChecklistItem>(`/ai-studio/tasks/${id}/checklist`, { text }),
  setChecklistItem: (itemId: string, done: boolean) => api.patch<AiStudioChecklistItem>(`/ai-studio/checklist/${itemId}`, { done }),
  removeChecklistItem: (itemId: string) => api.delete<{ removed: boolean }>(`/ai-studio/checklist/${itemId}`),
  /** 20270414000400: blockers and notes. */
  raiseBlocker: (id: string, b: AiStudioBlockerRaiseInput) => api.post<AiStudioBlocker>(`/ai-studio/tasks/${id}/blockers`, b),
  resolveBlocker: (blockerId: string, resolution: string | null) => api.post<AiStudioBlocker>(`/ai-studio/blockers/${blockerId}/resolve`, { resolution }),
  addTaskNote: (id: string, n: AiStudioTaskNoteInput) => api.post<AiStudioTaskNoteSaved>(`/ai-studio/tasks/${id}/notes`, n),
  addHandover: (id: string, h: AiStudioHandoverInput) => api.post<AiStudioHandoverSaved>(`/ai-studio/tasks/${id}/handover`, h),
  /** 20270414000400: the tasks the caller helps on; null on an older database. */
  tasksHelping: () => api.get<AiStudioTask[] | null>('/ai-studio/tasks-helping'),
  /** 20270414000500: dependencies between tasks, and subtasks (a subtask is a task with the parent's project). */
  linkTask: (id: string, l: AiStudioTaskLinkInput) => api.post<AiStudioTaskLinked>(`/ai-studio/tasks/${id}/links`, l),
  unlinkTask: (linkId: string) => api.delete<{ removed: boolean }>(`/ai-studio/links/${linkId}`),
  /** 20270414000700: the tickets a task works on (developers only; null for anyone else) */
  taskTickets: (id: string) => api.get<AiStudioTaskTicket[] | null>(`/ai-studio/tasks/${id}/tickets`),
  createSubtask: (parentId: string, t: Omit<AiStudioTaskForm, 'projectId'>) => api.post<AiStudioTaskCreated>(`/ai-studio/tasks/${parentId}/subtasks`, t),
  setTaskParent: (id: string, parentId: string | null) => api.patch<AiStudioTask>(`/ai-studio/tasks/${id}/parent`, { parentId }),
  /** 20270414000900: milestones and sprints (null before the migration). The database decides who may plan. */
  plan: (projectId: string) => api.get<AiStudioPlan | null>(`/ai-studio/projects/${projectId}/plan`),
  /** 20270414001000: the board of a project with its filters (the query string of boardQuery); null on an older database. */
  board: (projectId: string, query: string) => api.get<AiStudioBoard | null>(`/ai-studio/projects/${projectId}/board${query ? `?${query}` : ''}`),
  /** 20270414001100: workload and capacity of the people the reader may see in a window (two weeks from today by default); null on an older database. */
  workload: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const qs = q.toString();
    return api.get<AiStudioCapacity | null>(`/ai-studio/workload${qs ? `?${qs}` : ''}`);
  },
  saveWorkloadSettings: (hoursPerDay: number) => api.patch<{ hoursPerDay: number }>('/ai-studio/workload/settings', { hoursPerDay }),
  /** 20270414001200: an item in the project's backlog that nobody has yet; giving it to a person (the database decides who may) */
  addBacklog: (projectId: string, item: AiStudioBacklogAddInput) => api.post<AiStudioTaskCreated>(`/ai-studio/projects/${projectId}/backlog`, item),
  assignBacklog: (id: string, assigneeId: string, expectedVersion?: number) => api.post<AiStudioTask>(`/ai-studio/tasks/${id}/assign`, { assigneeId, expectedVersion }),
  /** 20270414001300: a task's code review rounds (null on an older database); submitting the work; deciding the latest round */
  taskReviews: (id: string) => api.get<AiStudioTaskReviews | null>(`/ai-studio/tasks/${id}/reviews`),
  submitReview: (id: string, body: AiStudioReviewSubmitInput) => api.post<AiStudioTaskReviews>(`/ai-studio/tasks/${id}/reviews`, body),
  decideReview: (reviewId: string, body: AiStudioReviewDecisionInput) => api.post<AiStudioTaskReviews>(`/ai-studio/reviews/${reviewId}/decision`, body),
  // 20270415001700: release records (null before the migration)
  releases: (projectId: string) => api.get<AiStudioProjectReleases | null>(`/ai-studio/projects/${projectId}/releases`),
  createRelease: (body: AiStudioReleaseInput) => api.post<AiStudioRelease>('/ai-studio/releases', body),
  updateRelease: (id: string, body: AiStudioReleaseInput) => api.patch<AiStudioRelease>(`/ai-studio/releases/${id}`, body),
  addReleaseItem: (id: string, body: AiStudioReleaseItemInput) => api.post<AiStudioRelease>(`/ai-studio/releases/${id}/items`, body),
  removeReleaseItem: (id: string, body: AiStudioReleaseItemInput) => api.post<AiStudioRelease>(`/ai-studio/releases/${id}/items/remove`, body),
  recordRelease: (id: string, body: AiStudioReleaseEventInput) => api.post<AiStudioRelease>(`/ai-studio/releases/${id}/events`, body),
  // 20270414001600: the QA decision, the completion and the definition of done (null before the migration)
  taskSignoff: (id: string) => api.get<AiStudioTaskSignoff | null>(`/ai-studio/tasks/${id}/signoff`),
  decideQa: (id: string, body: AiStudioQaDecisionInput) => api.post<AiStudioTaskSignoff>(`/ai-studio/tasks/${id}/qa-decision`, body),
  requestCompletion: (id: string, body: AiStudioCompletionRequestInput) => api.post<AiStudioTaskSignoff>(`/ai-studio/tasks/${id}/completion`, body),
  decideCompletion: (reviewId: string, body: AiStudioCompletionDecisionInput) => api.post<AiStudioTaskSignoff>(`/ai-studio/completions/${reviewId}/decision`, body),
  /** 20270414001400: a task's test cases and results (null on an older database); the plan; recording a result; the templates */
  taskTests: (id: string) => api.get<AiStudioTaskTests | null>(`/ai-studio/tasks/${id}/tests`),
  addTestCase: (id: string, body: AiStudioTestCaseAddInput) => api.post<AiStudioTaskTests>(`/ai-studio/tasks/${id}/test-cases`, body),
  updateTestCase: (caseId: string, body: AiStudioTestCaseUpdateInput) => api.patch<AiStudioTaskTests>(`/ai-studio/test-cases/${caseId}`, body),
  removeTestCase: (caseId: string, reason?: string) => api.post<AiStudioTaskTests>(`/ai-studio/test-cases/${caseId}/remove`, reason ? { reason } : {}),
  testCasesFromTemplate: (id: string, templateId: string) => api.post<AiStudioTaskTests>(`/ai-studio/tasks/${id}/test-cases/from-template`, { templateId }),
  testCasesFromCriteria: (id: string) => api.post<AiStudioTaskTests>(`/ai-studio/tasks/${id}/test-cases/from-criteria`, {}),
  recordTestRun: (id: string, body: AiStudioTestRunInput) => api.post<AiStudioTaskTests>(`/ai-studio/tasks/${id}/test-runs`, body),
  testTemplates: () => api.get<AiStudioTestTemplates | null>('/ai-studio/test-templates'),
  createTestTemplate: (body: AiStudioTestTemplateInput) => api.post<AiStudioTestTemplate>('/ai-studio/test-templates', body),
  updateTestTemplate: (templateId: string, body: AiStudioTestTemplateInput) => api.patch<AiStudioTestTemplate>(`/ai-studio/test-templates/${templateId}`, body),
  /** 20270414001500: the evidence files of a task's results; null on an older database */
  testEvidence: (id: string) => api.get<AiStudioTaskEvidence | null>(`/ai-studio/tasks/${id}/test-evidence`),
  beginEvidence: (runId: string, body: { fileName: string; mimeType: string; sizeBytes: number }) =>
    api.post<AiStudioEvidenceUploadTicket>(`/ai-studio/test-runs/${runId}/evidence`, body),
  completeEvidence: (fileId: string) => api.post<{ id: string; runId: string; name: string; mime: string; size: number }>(`/ai-studio/test-evidence/${fileId}/complete`, {}),
  abortEvidence: (fileId: string) => api.post<null>(`/ai-studio/test-evidence/${fileId}/abort`, {}),
  evidenceUrl: (fileId: string, action: 'view' | 'download' = 'view') => api.get<ClientDocumentUrl>(`/ai-studio/test-evidence/${fileId}/url`, { action }),
  createMilestone: (projectId: string, m: AiStudioMilestoneInput) => api.post<AiStudioMilestone>(`/ai-studio/projects/${projectId}/milestones`, m),
  updateMilestone: (id: string, m: AiStudioMilestoneInput) => api.patch<AiStudioMilestone>(`/ai-studio/milestones/${id}`, m),
  setMilestoneStatus: (id: string, s: AiStudioMilestoneStatusInput) => api.post<AiStudioMilestone>(`/ai-studio/milestones/${id}/status`, s),
  createSprint: (projectId: string, s: AiStudioSprintInput) => api.post<AiStudioSprint>(`/ai-studio/projects/${projectId}/sprints`, s),
  updateSprint: (id: string, s: AiStudioSprintInput) => api.patch<AiStudioSprint>(`/ai-studio/sprints/${id}`, s),
  startSprint: (id: string, version: number) => api.post<AiStudioSprint>(`/ai-studio/sprints/${id}/start`, { version }),
  closeSprint: (id: string, c: AiStudioSprintCloseInput) => api.post<AiStudioSprint>(`/ai-studio/sprints/${id}/close`, c),
  taskPlan: (id: string) => api.get<AiStudioTaskPlan | null>(`/ai-studio/tasks/${id}/plan`),
  setTaskPlan: (id: string, p: AiStudioTaskPlanInput) => api.patch<AiStudioTaskPlan>(`/ai-studio/tasks/${id}/plan`, p),
  /** 20270414000200: the project's code and details (the Managing Director / a Department Head). */
  saveProjectDetails: (id: string, d: AiStudioProjectDetailsInput) => api.patch<AiStudioProjectDetailsSaved>(`/ai-studio/projects/${id}/details`, d),
  editTask: (id: string, t: { title: string; description?: string; priority: string; dueDate?: string }) => api.patch<AiStudioTask>(`/ai-studio/tasks/${id}`, t),
  /** The Team Lead who gave it or the Department Head (the database decides). */
  deleteTask: (id: string) => api.delete<AiStudioTaskDeleteResult>(`/ai-studio/tasks/${id}`),
  updateTask: (id: string, u: { status: 'IN_PROGRESS' | 'ON_HOLD' | 'COMPLETED'; progress: number; note?: string; attachments?: string[] }) => api.post<AiStudioTask>(`/ai-studio/tasks/${id}/update`, u),
  reportContext: () => api.get<AiStudioReportContext>('/ai-studio/reports/context'),
  reports: (f: AiStudioReportsFilter) => api.get<AiStudioReportPage>('/ai-studio/reports', { ...f }),
  report: (id: string) => api.get<AiStudioReportDetail>(`/ai-studio/reports/${id}`),
  createReport: (r: AiStudioReportForm) => api.post<AiStudioReportDetail>('/ai-studio/reports', r),
  updateReport: (id: string, r: AiStudioReportForm) => api.patch<AiStudioReportDetail>(`/ai-studio/reports/${id}`, r),
  deleteDraft: (id: string) => api.delete<null>(`/ai-studio/reports/${id}`),
  review: (id: string, decision: 'APPROVE' | 'RETURN' | 'REJECT', comment?: string) => api.post<AiStudioReportDetail>(`/ai-studio/reports/${id}/review`, { decision, comment }),
  // HR's AI Studio Performance (20270302000100)
  hrAccess: () => api.get<AiStudioHrAccess>('/ai-studio/hr-performance/access'),
  setHrViewer: (profileId: string, allowed: boolean) => api.post<AiStudioHrAccess>('/ai-studio/hr-performance/viewers', { profileId, allowed }),
  hrPerformance: (from?: string, to?: string) => api.get<AiStudioHrPerformance>('/ai-studio/hr-performance', { from, to }),
  /** HR's Daily Report Reviews (20270620000100) */
  addHrReview: (reportId: string, note: string, clientRequestId: string) => api.post<AiStudioHrReview[]>(`/ai-studio/hr-performance/reports/${reportId}/reviews`, { note, clientRequestId }),
  hrAssign: (t: { assigneeId: string; title: string; description?: string; dueDate: string; clientRequestId: string }) => api.post<AiStudioHrAssigned>('/ai-studio/hr-performance/tasks', t),
  // the AI Studio weekly report: Team Lead -> the Super Admin (20270308000100)
  weeklyWeek: (weekStart: string) => api.get<AiStudioWeeklyWeek>('/ai-studio/weekly-reports/week', { weekStart }),
  weeklySave: (w: { weekStart: string; completedWork?: string; pendingWork?: string; achievements?: string; challenges?: string; remarks?: string; submit: boolean }) =>
    api.post<AiStudioWeeklyReport>('/ai-studio/weekly-reports', w),
  weeklyList: (f: { weekStart?: string; status?: AiStudioWeeklyStatus } = {}) => api.get<AiStudioWeeklyReport[]>('/ai-studio/weekly-reports', { ...f }),
  weeklyOpen: (id: string) => api.get<AiStudioWeeklyReport>(`/ai-studio/weekly-reports/${id}`),
  weeklyReview: (id: string, decision: 'ACKNOWLEDGE' | 'RETURN', comment?: string) => api.post<AiStudioWeeklyReport>(`/ai-studio/weekly-reports/${id}/review`, { decision, comment }),
  dailyReportOptions: (date: string) => api.get<AiStudioDailyReportOptions>('/ai-studio/daily-reports/options', { date }),
  dailyReportPreview: (reportDate: string, taskIds: string[]) => api.post<AiStudioDailyReportPreview>('/ai-studio/daily-reports/preview', { reportDate, taskIds }),
  /** 20270415002200: a work summary for a period (a person, a Team Lead's team, a project); null on an older database */
  workSummary: (q: { scope: AiStudioSummaryScope; id?: string; from: string; to: string }) =>
    api.get<AiStudioWorkSummaryPeriod | null>('/ai-studio/work-summaries', { scope: q.scope, ...(q.id ? { id: q.id } : {}), from: q.from, to: q.to }),
  // 20270415002600 (plan §24, D8): the Managing Director's command centre (null before its migration)
  commandCentre: () => api.get<AiStudioCommandCentre | null>('/ai-studio/command-centre'),
  attention: (kind: AiStudioAttentionKind, offset = 0, limit = 20) =>
    api.get<AiStudioAttentionPage | null>('/ai-studio/command-centre/attention', { kind, offset: String(offset), limit: String(limit) }),
  // 20270415002900 (plan §26): the knowledge base's links and the learnings (a list is null before its migration)
  kbLinks: (q: { q?: string; category?: string; projectId?: string; id?: string; offset?: number; limit?: number } = {}) =>
    api.get<AiStudioPage<AiStudioKbLink> | null>('/ai-studio/knowledge/links', {
      ...(q.q ? { q: q.q } : {}), ...(q.id ? { id: q.id } : {}), ...(q.category ? { category: q.category } : {}), ...(q.projectId ? { projectId: q.projectId } : {}),
      offset: String(q.offset ?? 0), limit: String(q.limit ?? 30)
    }),
  kbAdd: (l: AiStudioKbLinkInput) => api.post<AiStudioKbSaved>('/ai-studio/knowledge/links', l),
  kbChange: (id: string, l: AiStudioKbLinkInput) => api.patch<AiStudioKbSaved>(`/ai-studio/knowledge/links/${id}`, l),
  kbArchive: (id: string) => api.post<AiStudioArchived>(`/ai-studio/knowledge/links/${id}/archive`),
  learnings: (q: { q?: string; projectId?: string; taskId?: string; offset?: number; limit?: number } = {}) =>
    api.get<AiStudioPage<AiStudioLearningSummary> | null>('/ai-studio/knowledge/learnings', {
      ...(q.q ? { q: q.q } : {}), ...(q.projectId ? { projectId: q.projectId } : {}), ...(q.taskId ? { taskId: q.taskId } : {}),
      offset: String(q.offset ?? 0), limit: String(q.limit ?? 20)
    }),
  learning: (id: string) => api.get<AiStudioLearning>(`/ai-studio/knowledge/learnings/${id}`),
  learningAdd: (l: AiStudioLearningInput) => api.post<AiStudioLearningSaved>('/ai-studio/knowledge/learnings', l),
  learningChange: (id: string, l: AiStudioLearningInput) => api.patch<AiStudioLearningSaved>(`/ai-studio/knowledge/learnings/${id}`, l),
  learningArchive: (id: string) => api.post<AiStudioArchived>(`/ai-studio/knowledge/learnings/${id}/archive`),
  // 20270415002700: the command centre's project and person views (null before its migration)
  projectView: (id: string) => api.get<AiStudioProjectView | null>(`/ai-studio/command-centre/projects/${id}`),
  personView: (id: string) => api.get<AiStudioPersonView | null>(`/ai-studio/command-centre/people/${id}`),
  // 20270415002500 (D12): My Performance (null before its migration)
  myPerformance: () => api.get<AiStudioMyPerformance | null>('/ai-studio/my-performance'),
  answerPerformance: (id: string, a: AiStudioPerformanceAnswerInput) => api.post<AiStudioPerformanceAnswered>(`/ai-studio/my-performance/${id}/answer`, a),
  // 20270415002400 (D7): the draft scorecard (null before its migration)
  scorecard: () => api.get<AiStudioScorecardPolicies | null>('/ai-studio/scorecard'),
  saveScorecardDraft: (d: AiStudioScorecardDraftInput) => api.patch<AiStudioScorecardPolicy>('/ai-studio/scorecard/draft', d),
  scorecardPreview: (q: { from: string; to: string; leadId?: string }) =>
    api.get<AiStudioScorecardPreview | null>('/ai-studio/scorecard/preview', { from: q.from, to: q.to, ...(q.leadId ? { leadId: q.leadId } : {}) }),
  createDailyReport: (r: AiStudioDailyReportForm) => api.post<AiStudioReportDetail>('/ai-studio/daily-reports', r),
  updateDailyReport: (id: string, r: AiStudioDailyReportForm) => api.patch<AiStudioReportDetail>(`/ai-studio/daily-reports/${id}`, r),
  taskReports: (taskId: string) => api.get<AiStudioTaskReportEntry[]>(`/ai-studio/tasks/${taskId}/reports`),
  /** The Team Lead corrects a report waiting for their approval; `reason` is shown to the employee (20270214000100). */
  leadEdit: (id: string, e: { workCompleted?: string | null; workInProgress?: string | null; pendingWork?: string | null; blockers?: string | null; remarks?: string | null; reason: string }) =>
    api.post<AiStudioReportDetail>(`/ai-studio/reports/${id}/lead-edit`, e)
};
