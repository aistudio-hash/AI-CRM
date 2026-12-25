import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiStudioHrAccess, AiStudioHrAssigned, AiStudioHrPerformance, AiStudioHrReview, AiStudioWeeklyReport, AiStudioWeeklyWeek,
  AiStudioTaskDeleteResult, AiStudioAssignees, AiStudioTaskCreated, AiStudioTaskTicket, AiStudioProjectDetailsSaved, AiStudioTypeRule, AiStudioBlocker, AiStudioChecklistItem, AiStudioTaskPersonChange, AiStudioTaskNoteSaved, AiStudioTaskLinked, AiStudioHandoverSaved, AiStudioKbLink, AiStudioPage, AiStudioLearningSummary, AiStudioLearning, AiStudioKbSaved, AiStudioLearningSaved, AiStudioArchived,
  AiStudioPlan, AiStudioMilestone, AiStudioSprint, AiStudioTaskPlan, AiStudioBoard, AiStudioCapacity, AiStudioTaskReviews, AiStudioTaskSignoff, AiStudioTaskTests, AiStudioTestTemplate, AiStudioTestTemplates,
  AiStudioProjectReleases, AiStudioRelease,
  AiStudioDailyReportOptions, AiStudioDailyReportPreview, AiStudioDeadlines, AiStudioHome, AiStudioOverview, AiStudioPerson, AiStudioProject, AiStudioReportContext, AiStudioReportDetail,
  AiStudioReportPage, AiStudioTask, AiStudioTaskDetail, AiStudioTaskPage, AiStudioTaskReportEntry,
  AiStudioWorkSummaryPeriod, AiStudioScorecardPolicies, AiStudioScorecardPolicy, AiStudioScorecardPreview,
  AiStudioMyPerformance, AiStudioPerformanceAnswered, AiStudioCommandCentre, AiStudioAttentionPage, AiStudioProjectView, AiStudioPersonView, AiStudioLeaveRequest
} from '../../shared/contracts.js';
import type { AiStudioDailyReportInput, AiStudioHrAssignInput, AiStudioProjectDetailsInput, AiStudioTaskCreateFullInput, AiStudioTaskDetailsInput, AiStudioTaskMoveInput, AiStudioTaskReassignInput, AiStudioTypeRuleInput, AiStudioBlockerRaiseInput, AiStudioBlockerResolveInput, AiStudioChecklistAddInput, AiStudioTaskNoteInput, AiStudioHandoverInput, AiStudioKbLinkInput, AiStudioKbQuery, AiStudioLearningInput, AiStudioLearningQuery, AiStudioTaskPersonInput,
  AiStudioTaskLinkInput, AiStudioSubtaskCreateInput,
  AiStudioMilestoneInput, AiStudioMilestoneStatusInput, AiStudioSprintInput, AiStudioSprintCloseInput, AiStudioTaskPlanInput, AiStudioBoardQuery, AiStudioWorkloadQuery, AiStudioBacklogAddInput, AiStudioBacklogAssignInput,
  AiStudioReviewSubmitInput, AiStudioReviewDecisionInput,
  AiStudioTestCaseAddInput, AiStudioTestCaseUpdateInput, AiStudioTestRunInput, AiStudioTestTemplateInput,
  AiStudioQaDecisionInput, AiStudioCompletionRequestInput, AiStudioCompletionDecisionInput,
  AiStudioReleaseInput, AiStudioReleaseItemInput, AiStudioReleaseEventInput, AiStudioWorkSummaryQuery,
  AiStudioTaskCancelInput, AiStudioTaskRestoreInput, AiStudioScorecardDraftInput, AiStudioScorecardPreviewQuery,
  AiStudioPerformanceAnswerInput, AiStudioAttentionQuery } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { unwrap } from './base.js';

const isMissingFunction = (error: { code?: string; message?: string }) => error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '');

const RELEASES_OFF = 'Releases are not switched on yet. Ask the administrator to run the AI Studio releases migration.';

const KB_OFF = 'The knowledge base is not switched on yet. Ask the administrator to run the AI Studio knowledge base migration.';
const HR_REVIEWS_OFF = 'Daily Report Reviews are not switched on yet. Ask the administrator to run the AI Studio simple reports migration.';
const HANDOVER_OFF = 'Handovers are not switched on yet. Ask the administrator to run the AI Studio handover migration.';
const CANCEL_OFF = 'Cancelling tasks is not switched on yet. Ask the administrator to run the AI Studio cancelled tasks migration.';

type ProjectSaved = Pick<AiStudioProject, 'id' | 'name' | 'description' | 'status' | 'createdAt' | 'deadlineAt'>;

/** AI Studio: projects, tasks and daily reports. Every rule (who sees what, who decides) is in the database functions; the caller's JWT is what they read. */
export class AiStudioRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    return unwrap(await this.db.rpc(name, args)) as T;
  }

  overview() { return this.rpc<AiStudioOverview>('ai_studio_overview'); }
  /** The Home page (20270414000100). null on a database that has not run that migration yet: the screen then shows the earlier Overview. */
  async home(): Promise<AiStudioHome | null> {
    const { data, error } = await this.db.rpc('ai_studio_home');
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return null;
    return unwrap({ data, error }) as AiStudioHome;
  }
  people() { return this.rpc<AiStudioPerson[]>('ai_studio_people'); }

  projects() { return this.rpc<AiStudioProject[]>('ai_studio_projects_list'); }
  /** 20270508000200: every AI Studio leave request, for the Super Admin (the database refuses anybody else). */
  leaveList(q: { search?: string; from?: string; to?: string; status?: string }) {
    return this.rpc<{ items: AiStudioLeaveRequest[] }>('ai_studio_leave_list', { p_search: q.search ?? null, p_from: q.from ?? null, p_to: q.to ?? null, p_status: q.status ?? null });
  }
  saveProject(id: string | null, i: { name: string; description?: string | null; status?: string; deadlineAt?: string | null }) {
    const base = { p_id: id, p_name: i.name, p_description: i.description ?? null, p_status: i.status ?? null };
    // Only a request that touches the deadline uses the deadline function: a database that has not run migration 20270119000100 still saves projects as before.
    return i.deadlineAt !== undefined
      ? this.rpc<ProjectSaved>('ai_studio_project_save_with_deadline', { ...base, p_deadline: i.deadlineAt, p_set_deadline: true })
      : this.rpc<ProjectSaved>('ai_studio_project_save', base);
  }
  /** The clock: running projects with a deadline, soonest first, with the server's own time. */
  deadlines() { return this.rpc<AiStudioDeadlines>('ai_studio_deadlines'); }
  assignProject(projectId: string, profileId: string, assign: boolean) {
    return this.rpc<{ projectId: string; profileId: string; assigned: boolean }>('ai_studio_project_assign', { p_project: projectId, p_profile: profileId, p_assign: assign });
  }
  /**
   * Before an account is made: the projects (and Team Lead) chosen for a new AI Studio employee are valid. A no-op for any other department.
   * On a database without the AI Studio migration the check is skipped (employees of every other department are still created), unless the
   * request asked for AI Studio projects.
   */
  async checkPlacement(i: { departmentId?: string; role: string; teamId?: string; projectIds?: string[]; leadId?: string }): Promise<void> {
    const { error } = await this.db.rpc('ai_studio_project_check', {
      p_department: i.departmentId ?? null, p_role: i.role, p_team: i.teamId ?? null, p_projects: i.projectIds ?? [], p_lead: i.leadId ?? null
    });
    if (!error) return;
    if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) {
      if (i.projectIds?.length || i.leadId) throw new AppError('SERVICE_UNAVAILABLE', 'AI Studio is not set up in the database yet. Ask the administrator to run the AI Studio migration.');
      return;
    }
    unwrap({ data: null, error });
  }
  /** Assigns Team Members (one or many) to an active AI Studio Team Lead: all or nothing. */
  assignLead(memberIds: string[], leadId: string) { return this.rpc<{ leadId: string; assigned: number; alreadyAssigned: number }>('ai_studio_assign_lead', { p_members: memberIds, p_lead: leadId }); }
  /** Changes the Team Lead of a Team Member (Department Head / Super Admin); the new lead must be on the member's projects. */
  setLead(memberId: string, leadId: string) { return this.rpc<{ memberId: string; leadId: string }>('ai_studio_set_lead', { p_member: memberId, p_lead: leadId }); }
  /** Names the Team Lead of a Team Member (Department Head / Super Admin): the existing function every department uses. */
  async assignDirectLead(memberId: string, leadId: string) {
    await this.rpc<unknown>('assign_direct_lead', { p_member: memberId, p_lead: leadId });
  }

  tasks(q: { scope: string; projectId?: string; status?: string; assigneeId?: string; kind?: string; page: number; pageSize: number }) {
    // the my team / cross-team filter is ai_studio_tasks_page (20270221000100); without it the earlier list, so it also works on an older database
    const args = { p_scope: q.scope, p_project: q.projectId ?? null, p_status: q.status ?? null, p_assignee: q.assigneeId ?? null, p_page: q.page, p_page_size: q.pageSize };
    return q.kind ? this.rpc<AiStudioTaskPage>('ai_studio_tasks_page', { ...args, p_kind: q.kind }) : this.rpc<AiStudioTaskPage>('ai_studio_tasks_list', args);
  }
  /** Who a task of this project can go to, grouped by team, with their workload (20270221000100). */
  assignees(projectId: string) { return this.rpc<AiStudioAssignees>('ai_studio_assignees', { p_project: projectId }); }
  task(id: string) { return this.rpc<AiStudioTaskDetail>('ai_studio_task_get', { p_task: id }); }
  assignTask(i: { projectId: string; assigneeId: string; title: string; description?: string | null; priority: string; dueDate?: string | null; attachments?: string[] }) {
    return this.rpc<AiStudioTask>('ai_studio_task_assign', {
      p_project: i.projectId, p_assignee: i.assigneeId, p_title: i.title, p_description: i.description ?? null, p_priority: i.priority, p_due: i.dueDate ?? null,
      p_links: i.attachments ?? null
    });
  }
  /** The assign form with the structured fields, once per clientRequestId (20270414000200). Before that migration is run: the earlier function, with
   *  the earlier fields only (fieldsSaved false, so the screen can say so). */
  async createTask(i: AiStudioTaskCreateFullInput): Promise<AiStudioTaskCreated> {
    const { data, error } = await this.db.rpc('ai_studio_task_create', { p: i });
    if (error && isMissingFunction(error)) return { ...(await this.assignTask(i)), fieldsSaved: false };
    return { ...(unwrap({ data, error }) as AiStudioTaskCreated), fieldsSaved: true };
  }
  /** 20270414000200: the structured fields of a task, with the version the screen loaded. */
  saveTaskDetails(id: string, i: AiStudioTaskDetailsInput) {
    const { expectedVersion, ...fields } = i;
    return this.rpc<AiStudioTask>('ai_studio_task_details_save', { p_task: id, p: fields, p_expected_version: expectedVersion ?? null });
  }
  /** 20270414000200: a task ID (CRM-0142) or uuid -> the task's uuid, only for a task the caller may see. null before that migration is run. */
  async resolveTask(ref: string): Promise<{ id: string } | null> {
    const { data, error } = await this.db.rpc('ai_studio_task_resolve', { p_ref: ref });
    if (error && isMissingFunction(error)) return null;
    return { id: unwrap({ data, error }) as string };
  }
  /** 20270414000200: the project's code and details (the Managing Director / a Department Head). */
  saveProjectDetails(id: string, i: AiStudioProjectDetailsInput) {
    return this.rpc<AiStudioProjectDetailsSaved>('ai_studio_project_details_save', { p_project: id, p: i });
  }
  /** 20270414000300: the next stage (the database decides who may make which move), with the version and a request key. */
  moveTask(id: string, i: AiStudioTaskMoveInput) {
    return this.rpc<AiStudioTask & { duplicate?: boolean }>('ai_studio_task_move', {
      p_task: id, p_stage: i.stage, p_note: i.note ?? null, p_expected_version: i.expectedVersion ?? null, p_client_request_id: i.clientRequestId ?? null
    });
  }
  /** 20270415002300 (D14): cancel with a reason (the task's editors; the database decides), with the version and a request key. */
  async cancelTask(id: string, i: AiStudioTaskCancelInput): Promise<AiStudioTask & { duplicate?: boolean }> {
    const { data, error } = await this.db.rpc('ai_studio_task_cancel', {
      p_task: id, p_reason: i.reason, p_expected_version: i.expectedVersion ?? null, p_client_request_id: i.clientRequestId ?? null
    });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', CANCEL_OFF);
    return unwrap({ data, error }) as AiStudioTask & { duplicate?: boolean };
  }
  /** 20270415002300: back to the stage it had before it was cancelled. */
  async restoreTask(id: string, i: AiStudioTaskRestoreInput): Promise<AiStudioTask> {
    const { data, error } = await this.db.rpc('ai_studio_task_restore', { p_task: id, p_note: i.note ?? null, p_expected_version: i.expectedVersion ?? null });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', CANCEL_OFF);
    return unwrap({ data, error }) as AiStudioTask;
  }
  /** 20270414000300: to another person, with a reason (the rules of giving a task). */
  reassignTask(id: string, i: AiStudioTaskReassignInput) {
    return this.rpc<AiStudioTask>('ai_studio_task_reassign', { p_task: id, p_assignee: i.assigneeId, p_reason: i.reason, p_expected_version: i.expectedVersion ?? null });
  }
  /** 20270414000300: the rules per task type; null before that migration is run. */
  async typeRules(): Promise<AiStudioTypeRule[] | null> {
    const { data, error } = await this.db.rpc('ai_studio_type_rules');
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTypeRule[];
  }
  saveTypeRule(type: string, i: AiStudioTypeRuleInput) { return this.rpc<AiStudioTypeRule>('ai_studio_type_rule_save', { p_type: type, p: i }); }
  /** 20270414000400: the people on a task, its checklist, blockers and notes (the database decides who may). */
  addTaskPerson(id: string, i: AiStudioTaskPersonInput) {
    return this.rpc<AiStudioTaskPersonChange>('ai_studio_task_people_add', { p_task: id, p_profile: i.profileId, p_role: i.role });
  }
  removeTaskPerson(id: string, i: AiStudioTaskPersonInput) {
    return this.rpc<AiStudioTaskPersonChange>('ai_studio_task_people_remove', { p_task: id, p_profile: i.profileId, p_role: i.role });
  }
  addChecklistItem(id: string, i: AiStudioChecklistAddInput) { return this.rpc<AiStudioChecklistItem>('ai_studio_checklist_add', { p_task: id, p_text: i.text }); }
  setChecklistItem(itemId: string, done: boolean) { return this.rpc<AiStudioChecklistItem>('ai_studio_checklist_set', { p_item: itemId, p_done: done }); }
  removeChecklistItem(itemId: string) { return this.rpc<{ removed: boolean }>('ai_studio_checklist_remove', { p_item: itemId }); }
  raiseBlocker(id: string, i: AiStudioBlockerRaiseInput) { return this.rpc<AiStudioBlocker>('ai_studio_blocker_raise', { p_task: id, p: i }); }
  resolveBlocker(blockerId: string, i: AiStudioBlockerResolveInput) {
    return this.rpc<AiStudioBlocker>('ai_studio_blocker_resolve', { p_blocker: blockerId, p_resolution: i.resolution ?? null });
  }
  addTaskNote(id: string, i: AiStudioTaskNoteInput) {
    return this.rpc<AiStudioTaskNoteSaved>('ai_studio_task_note', { p_task: id, p_note: i.note, p_client_request_id: i.clientRequestId ?? null });
  }
  /** 20270415002800: the handover at the end of a work session. */
  async addHandover(id: string, i: AiStudioHandoverInput): Promise<AiStudioHandoverSaved> {
    const { clientRequestId, ...handover } = i;
    const { data, error } = await this.db.rpc('ai_studio_task_handover', { p_task: id, p_handover: handover, p_client_request_id: clientRequestId ?? null });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', HANDOVER_OFF);
    return unwrap({ data, error }) as AiStudioHandoverSaved;
  }
  /** 20270414000400: the tasks the caller helps on; null before that migration is run. */
  async tasksHelping(): Promise<AiStudioTask[] | null> {
    const { data, error } = await this.db.rpc('ai_studio_tasks_helping');
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTask[];
  }
  /** 20270414000500: dependencies between tasks and subtasks (the database decides who may and refuses a circle). */
  linkTask(id: string, i: AiStudioTaskLinkInput) { return this.rpc<AiStudioTaskLinked>('ai_studio_task_link', { p_task: id, p_other: i.other, p_kind: i.kind }); }
  unlinkTask(linkId: string) { return this.rpc<{ removed: boolean }>('ai_studio_task_unlink', { p_link: linkId }); }
  /** 20270414000700: a task's tickets (developers only; null for anyone else, and before the migration) */
  async taskTickets(id: string): Promise<AiStudioTaskTicket[] | null> {
    const { data, error } = await this.db.rpc('ai_studio_task_tickets', { p_task: id });
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return null;
    return unwrap({ data, error }) as AiStudioTaskTicket[] | null;
  }
  createSubtask(parentId: string, i: AiStudioSubtaskCreateInput) { return this.rpc<AiStudioTaskCreated>('ai_studio_subtask_create', { p_parent: parentId, p: i }); }
  setTaskParent(id: string, parentId: string | null) { return this.rpc<AiStudioTask>('ai_studio_task_set_parent', { p_task: id, p_parent: parentId }); }
  /** 20270414000900: a project's milestones and sprints; null before that migration is run (the screens then offer no plan). */
  async plan(projectId: string): Promise<AiStudioPlan | null> {
    const { data, error } = await this.db.rpc('ai_studio_plan', { p_project: projectId });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioPlan;
  }
  /** 20270414001000: a project's board; null before that migration is run (the screen then says the board is not switched on). */
  async board(projectId: string, q: AiStudioBoardQuery): Promise<AiStudioBoard | null> {
    const { data, error } = await this.db.rpc('ai_studio_board', { p_project: projectId, p: q });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioBoard;
  }
  /** 20270414001100: workload and capacity of the people the caller may see; null before that migration is run (the card is not shown). */
  async workload(q: AiStudioWorkloadQuery): Promise<AiStudioCapacity | null> {
    const { data, error } = await this.db.rpc('ai_studio_capacity', { p: q });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioCapacity;
  }
  /** 20270414001200: an item in a project's backlog that nobody has yet; before the migration the backlog is not switched on. */
  async addBacklog(projectId: string, i: AiStudioBacklogAddInput): Promise<AiStudioTaskCreated> {
    const { data, error } = await this.db.rpc('ai_studio_backlog_add', { p: { ...i, projectId } });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'The backlog is not switched on yet. Ask the administrator to run the AI Studio backlog migration.');
    return { ...(unwrap({ data, error }) as AiStudioTaskCreated), fieldsSaved: true };
  }
  async assignBacklog(id: string, i: AiStudioBacklogAssignInput): Promise<AiStudioTask> {
    const { data, error } = await this.db.rpc('ai_studio_backlog_assign', { p_task: id, p_assignee: i.assigneeId, p_expected_version: i.expectedVersion ?? null });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'The backlog is not switched on yet. Ask the administrator to run the AI Studio backlog migration.');
    return unwrap({ data, error }) as AiStudioTask;
  }
  /** 20270414001300: a task's code review rounds; null before the migration (the task window then shows no review section). */
  async taskReviews(id: string): Promise<AiStudioTaskReviews | null> {
    const { data, error } = await this.db.rpc('ai_studio_task_reviews', { p_task: id });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTaskReviews;
  }
  async submitReview(id: string, i: AiStudioReviewSubmitInput): Promise<AiStudioTaskReviews> {
    const { data, error } = await this.db.rpc('ai_studio_review_submit', { p_task: id, p: i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'Code review is not switched on yet. Ask the administrator to run the AI Studio code review migration.');
    return unwrap({ data, error }) as AiStudioTaskReviews;
  }
  async decideReview(reviewId: string, i: AiStudioReviewDecisionInput): Promise<AiStudioTaskReviews> {
    const { data, error } = await this.db.rpc('ai_studio_review_decide', {
      p_review: reviewId, p_decision: i.decision, p_comments: i.comments ?? null, p_expected_version: i.expectedVersion ?? null
    });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'Code review is not switched on yet. Ask the administrator to run the AI Studio code review migration.');
    return unwrap({ data, error }) as AiStudioTaskReviews;
  }
  /** 20270414001600: the QA decision, the completion and the definition of done of a task; null before the migration (no sign-off section). */
  async taskSignoff(id: string): Promise<AiStudioTaskSignoff | null> {
    const { data, error } = await this.db.rpc('ai_studio_task_signoff', { p_task: id });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTaskSignoff;
  }
  async decideQa(id: string, i: AiStudioQaDecisionInput): Promise<AiStudioTaskSignoff> {
    const { data, error } = await this.db.rpc('ai_studio_qa_decide', { p_task: id, p: i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'The QA decision is not switched on yet. Ask the administrator to run the AI Studio sign-off migration.');
    return unwrap({ data, error }) as AiStudioTaskSignoff;
  }
  async requestCompletion(id: string, i: AiStudioCompletionRequestInput): Promise<AiStudioTaskSignoff> {
    const { data, error } = await this.db.rpc('ai_studio_completion_request', { p_task: id, p: i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'The completion sign-off is not switched on yet. Ask the administrator to run the AI Studio sign-off migration.');
    return unwrap({ data, error }) as AiStudioTaskSignoff;
  }
  async decideCompletion(reviewId: string, i: AiStudioCompletionDecisionInput): Promise<AiStudioTaskSignoff> {
    const { data, error } = await this.db.rpc('ai_studio_completion_decide', { p_review: reviewId, p: i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'The completion sign-off is not switched on yet. Ask the administrator to run the AI Studio sign-off migration.');
    return unwrap({ data, error }) as AiStudioTaskSignoff;
  }
  /** 20270415001700: a project's releases; null before the migration (the screen says releases are not switched on). */
  async releases(projectId: string): Promise<AiStudioProjectReleases | null> {
    const { data, error } = await this.db.rpc('ai_studio_releases', { p_project: projectId });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioProjectReleases;
  }
  async saveRelease(id: string | null, i: AiStudioReleaseInput): Promise<AiStudioRelease> {
    const { data, error } = await this.db.rpc('ai_studio_release_save', { p: id ? { ...i, id } : i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', RELEASES_OFF);
    return unwrap({ data, error }) as AiStudioRelease;
  }
  async addReleaseItem(id: string, i: AiStudioReleaseItemInput): Promise<AiStudioRelease> {
    const { data, error } = await this.db.rpc('ai_studio_release_item_add', { p_release: id, p_task: i.taskId, p_expected: i.expectedVersion ?? null });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', RELEASES_OFF);
    return unwrap({ data, error }) as AiStudioRelease;
  }
  async removeReleaseItem(id: string, i: AiStudioReleaseItemInput): Promise<AiStudioRelease> {
    const { data, error } = await this.db.rpc('ai_studio_release_item_remove', { p_release: id, p_task: i.taskId, p_expected: i.expectedVersion ?? null });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', RELEASES_OFF);
    return unwrap({ data, error }) as AiStudioRelease;
  }
  async recordRelease(id: string, i: AiStudioReleaseEventInput): Promise<AiStudioRelease> {
    const { data, error } = await this.db.rpc('ai_studio_release_record', { p_release: id, p: i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', RELEASES_OFF);
    return unwrap({ data, error }) as AiStudioRelease;
  }
  /** 20270414001400: a task's test cases and results; null before the migration (the task window then shows no test section). */
  async taskTests(id: string): Promise<AiStudioTaskTests | null> {
    const { data, error } = await this.db.rpc('ai_studio_task_tests', { p_task: id });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTaskTests;
  }
  /** 20270414001400: the test templates; null before the migration */
  async testTemplates(): Promise<AiStudioTestTemplates | null> {
    const { data, error } = await this.db.rpc('ai_studio_test_templates');
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTestTemplates;
  }
  private async testing<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'Testing is not switched on yet. Ask the administrator to run the AI Studio test cases migration.');
    return unwrap({ data, error }) as T;
  }
  addTestCase(id: string, i: AiStudioTestCaseAddInput) { return this.testing<AiStudioTaskTests>('ai_studio_test_case_add', { p_task: id, p: i }); }
  updateTestCase(caseId: string, i: AiStudioTestCaseUpdateInput) { return this.testing<AiStudioTaskTests>('ai_studio_test_case_update', { p_case: caseId, p: i }); }
  removeTestCase(caseId: string, reason: string | null) { return this.testing<AiStudioTaskTests>('ai_studio_test_case_remove', { p_case: caseId, p_reason: reason }); }
  testCasesFromTemplate(id: string, templateId: string) { return this.testing<AiStudioTaskTests>('ai_studio_test_cases_from_template', { p_task: id, p_template: templateId }); }
  testCasesFromCriteria(id: string) { return this.testing<AiStudioTaskTests>('ai_studio_test_cases_from_criteria', { p_task: id }); }
  recordTestRun(id: string, i: AiStudioTestRunInput) { return this.testing<AiStudioTaskTests>('ai_studio_test_run_record', { p_task: id, p: i }); }
  saveTestTemplate(templateId: string | null, i: AiStudioTestTemplateInput) { return this.testing<AiStudioTestTemplate>('ai_studio_test_template_save', { p_id: templateId, p: i }); }
  saveWorkloadSettings(hoursPerDay: number) { return this.rpc<{ hoursPerDay: number }>('ai_studio_workload_settings_save', { p_hours: hoursPerDay }); }
  saveMilestone(target: { projectId: string } | { id: string }, i: AiStudioMilestoneInput) {
    return this.rpc<AiStudioMilestone>('ai_studio_milestone_save', { p: { ...i, ...target } });
  }
  setMilestoneStatus(id: string, i: AiStudioMilestoneStatusInput) {
    return this.rpc<AiStudioMilestone>('ai_studio_milestone_set_status', { p_id: id, p_status: i.status, p_version: i.version, p_reason: i.reason ?? null });
  }
  saveSprint(target: { projectId: string } | { id: string }, i: AiStudioSprintInput) {
    return this.rpc<AiStudioSprint>('ai_studio_sprint_save', { p: { ...i, ...target } });
  }
  startSprint(id: string, version: number) { return this.rpc<AiStudioSprint>('ai_studio_sprint_start', { p_id: id, p_version: version }); }
  closeSprint(id: string, i: AiStudioSprintCloseInput) {
    return this.rpc<AiStudioSprint>('ai_studio_sprint_close', { p_id: id, p_version: i.version, p_next: i.nextSprintId, p_retro: i.retroNotes ?? null });
  }
  /** a task's place in the plan; null before the migration */
  async taskPlan(id: string): Promise<AiStudioTaskPlan | null> {
    const { data, error } = await this.db.rpc('ai_studio_task_plan', { p_task: id });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTaskPlan;
  }
  setTaskPlan(id: string, i: AiStudioTaskPlanInput) { return this.rpc<AiStudioTaskPlan>('ai_studio_task_plan_set', { p_task: id, p: i }); }
  editTask(id: string, i: { title: string; description?: string | null; priority: string; dueDate?: string | null }) {
    return this.rpc<AiStudioTask>('ai_studio_task_edit', { p_task: id, p_title: i.title, p_description: i.description ?? null, p_priority: i.priority, p_due: i.dueDate ?? null });
  }
  deleteTask(id: string) { return this.rpc<AiStudioTaskDeleteResult>('ai_studio_task_delete', { p_task: id }); }
  updateTask(id: string, i: { status: string; progress: number; note?: string | null; attachments?: string[] }) {
    return this.rpc<AiStudioTask>('ai_studio_task_update', { p_task: id, p_status: i.status, p_progress: i.progress, p_note: i.note ?? null, p_links: i.attachments ?? null });
  }

  reportContext() { return this.rpc<AiStudioReportContext>('ai_studio_report_context'); }
  reports(q: { view: string; projectId?: string; status?: string; leadId?: string; authorId?: string; from?: string; to?: string; page: number; pageSize: number; blockers?: boolean; crossTeam?: boolean }) {
    return this.rpc<AiStudioReportPage>('ai_studio_reports_page', {
      p_view: q.view, p_project: q.projectId ?? null, p_status: q.status ?? null, p_lead: q.leadId ?? null, p_author: q.authorId ?? null,
      p_from: q.from ?? null, p_to: q.to ?? null, p_page: q.page, p_page_size: q.pageSize, p_blockers: q.blockers ?? null, p_cross_team: q.crossTeam ?? null
    });
  }
  // ---- the consolidated daily report (20270219000100): the database builds it from the task history and checks every id ----
  dailyReportOptions(date: string) { return this.rpc<AiStudioDailyReportOptions>('ai_studio_daily_report_options', { p_date: date }); }
  dailyReportPreview(date: string, taskIds: string[]) { return this.rpc<AiStudioDailyReportPreview>('ai_studio_daily_report_preview', { p_date: date, p_tasks: taskIds }); }
  /** 20270415002400 (D7): the scorecard policies; null before that migration is run. */
  async scorecardPolicies(): Promise<AiStudioScorecardPolicies | null> {
    const { data, error } = await this.db.rpc('ai_studio_scorecard_policies');
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioScorecardPolicies;
  }
  /** 20270415002400: the Managing Director changes the draft (the database decides). */
  async saveScorecardDraft(i: AiStudioScorecardDraftInput): Promise<AiStudioScorecardPolicy> {
    const { data, error } = await this.db.rpc('ai_studio_scorecard_policy_save', {
      p_weights: i.weights, p_team_target: i.teamTarget, p_note: i.note ?? null, p_expected_revision: i.expectedRevision ?? null
    });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'The scorecard is not switched on yet. Ask the administrator to run the AI Studio scorecard migration.');
    return unwrap({ data, error }) as AiStudioScorecardPolicy;
  }
  /** 20270415002400: the current score next to the draft's, per member in the reader's scope; null before that migration is run. */
  async scorecardPreview(q: AiStudioScorecardPreviewQuery): Promise<AiStudioScorecardPreview | null> {
    const { data, error } = await this.db.rpc('ai_studio_scorecard_preview', { p_from: q.from, p_to: q.to, p_lead: q.leadId ?? null, p_version: q.version ?? null });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioScorecardPreview;
  }
  /** 20270415002500 (D12): an AI Studio Team Member's own approved performance records; null before that migration is run. */
  async myPerformance(): Promise<AiStudioMyPerformance | null> {
    const { data, error } = await this.db.rpc('ai_studio_my_performance');
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioMyPerformance;
  }
  /** 20270415002500: acknowledge one, or ask for a correction (the database checks it is the caller's own approved record). */
  async answerPerformance(id: string, i: AiStudioPerformanceAnswerInput): Promise<AiStudioPerformanceAnswered> {
    const { data, error } = await this.db.rpc('ai_studio_performance_acknowledge', { p_record: id, p_decision: i.decision, p_remarks: i.remarks ?? null, p_version: i.version ?? null });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', 'My Performance is not switched on yet. Ask the administrator to run the AI Studio My Performance migration.');
    return unwrap({ data, error }) as AiStudioPerformanceAnswered;
  }
  /** 20270415002600 (plan §24, D8): the Managing Director's command centre; null before that migration is run. */
  async commandCentre(): Promise<AiStudioCommandCentre | null> {
    const { data, error } = await this.db.rpc('ai_studio_command_centre');
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioCommandCentre;
  }
  /** 20270415002900 (10b): the knowledge base's links and the learnings; a list is null before that migration is run, a change is refused. */
  async kbList(q: AiStudioKbQuery): Promise<AiStudioPage<AiStudioKbLink> | null> {
    const { data, error } = await this.db.rpc('ai_studio_kb_list', {
      p_query: q.q ?? null, p_category: q.category ?? null, p_project: q.projectId ?? null, p_offset: q.offset, p_limit: q.limit, p_id: q.id ?? null
    });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioPage<AiStudioKbLink>;
  }
  async kbSave(id: string | null, i: AiStudioKbLinkInput): Promise<AiStudioKbSaved> {
    const { data, error } = await this.db.rpc('ai_studio_kb_save', { p_id: id, p_link: i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', KB_OFF);
    return unwrap({ data, error }) as AiStudioKbSaved;
  }
  kbArchive(id: string) { return this.rpc<AiStudioArchived>('ai_studio_kb_archive', { p_id: id }); }
  async learnings(q: AiStudioLearningQuery): Promise<AiStudioPage<AiStudioLearningSummary> | null> {
    const { data, error } = await this.db.rpc('ai_studio_learnings_list', {
      p_query: q.q ?? null, p_project: q.projectId ?? null, p_task: q.taskId ?? null, p_offset: q.offset, p_limit: q.limit
    });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioPage<AiStudioLearningSummary>;
  }
  learning(id: string) { return this.rpc<AiStudioLearning>('ai_studio_learning_get', { p_id: id }); }
  async learningSave(id: string | null, i: AiStudioLearningInput): Promise<AiStudioLearningSaved> {
    const { clientRequestId, ...learning } = i;
    const { data, error } = await this.db.rpc('ai_studio_learning_save', { p_id: id, p_learning: learning, p_client_request_id: clientRequestId ?? null });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', KB_OFF);
    return unwrap({ data, error }) as AiStudioLearningSaved;
  }
  learningArchive(id: string) { return this.rpc<AiStudioArchived>('ai_studio_learning_archive', { p_id: id }); }
  /** 20270415002600: one attention list, a page at a time; null before that migration is run. */
  async attention(q: AiStudioAttentionQuery): Promise<AiStudioAttentionPage | null> {
    const { data, error } = await this.db.rpc('ai_studio_attention', { p_kind: q.kind, p_offset: q.offset, p_limit: q.limit });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioAttentionPage;
  }
  /** 20270415002700 (9b): a project's view and a person's view; null before that migration is run. */
  async projectView(id: string): Promise<AiStudioProjectView | null> {
    const { data, error } = await this.db.rpc('ai_studio_project_view', { p_project: id });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioProjectView;
  }
  async personView(id: string): Promise<AiStudioPersonView | null> {
    const { data, error } = await this.db.rpc('ai_studio_person_view', { p_person: id });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioPersonView;
  }
  /** 20270415002200: a work summary for a period; null before that migration is run (the screen says so). */
  async workSummary(q: AiStudioWorkSummaryQuery): Promise<AiStudioWorkSummaryPeriod | null> {
    const { data, error } = await this.db.rpc('ai_studio_work_summary_period', { p_scope: q.scope, p_id: q.id ?? null, p_from: q.from, p_to: q.to });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioWorkSummaryPeriod;
  }
  async saveDailyReport(id: string | null, i: AiStudioDailyReportInput): Promise<AiStudioReportDetail> {
    // 20270620000100: the report and its tasks' progress in one transaction (the form sends the progress only where the database asked for it)
    if (i.submit && i.taskProgress) {
      return this.rpc<AiStudioReportDetail>('ai_studio_daily_report_submit', {
        p_id: id, p_date: i.reportDate, p_tasks: i.taskIds, p_work_completed: i.workCompleted ?? null, p_pending_work: i.pendingWork ?? null,
        p_blockers: i.blockers ?? null, p_tomorrow_plan: i.tomorrowPlan ?? null, p_remarks: i.remarks ?? null, p_description: i.workDescription ?? null, p_progress: i.taskProgress
      });
    }
    return this.rpc<AiStudioReportDetail>('ai_studio_daily_report_save', {
      p_id: id, p_date: i.reportDate, p_tasks: i.taskIds, p_work_completed: i.workCompleted ?? null, p_pending_work: i.pendingWork ?? null,
      p_blockers: i.blockers ?? null, p_tomorrow_plan: i.tomorrowPlan ?? null, p_remarks: i.remarks ?? null, p_submit: i.submit, p_expected: i.expectedUpdateIds ?? null,
      p_description: i.workDescription ?? null
    });
  }
  // HR's AI Studio Performance (20270302000100): the database checks the caller (the HR employees the Super Admin named, or the Super Admin)
  hrAccess() { return this.rpc<AiStudioHrAccess>('ai_studio_hr_access_info'); }
  setHrViewer(profileId: string, allowed: boolean) { return this.rpc<AiStudioHrAccess>('ai_studio_hr_viewer_set', { p_profile: profileId, p_allowed: allowed }); }
  /** With HR's reviews (20270620000100); before that migration is run, the same answer without them. */
  async hrPerformance(from: string | null, to: string | null): Promise<AiStudioHrPerformance> {
    const { data, error } = await this.db.rpc('ai_studio_hr_report_reviews', { p_from: from, p_to: to });
    if (error && isMissingFunction(error)) return this.rpc<AiStudioHrPerformance>('ai_studio_hr_performance', { p_from: from, p_to: to });
    return unwrap({ data, error }) as AiStudioHrPerformance;
  }
  async addHrReview(id: string, note: string, requestId: string): Promise<AiStudioHrReview[]> {
    const { data, error } = await this.db.rpc('ai_studio_report_review_add', { p_report: id, p_note: note, p_request: requestId });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', HR_REVIEWS_OFF);
    return unwrap({ data, error }) as AiStudioHrReview[];
  }
  async hrAssign(i: AiStudioHrAssignInput): Promise<AiStudioHrAssigned> {
    const { data, error } = await this.db.rpc('ai_studio_hr_assign', { p: i });
    if (error && isMissingFunction(error)) throw new AppError('SERVICE_UNAVAILABLE', HR_REVIEWS_OFF);
    return unwrap({ data, error }) as AiStudioHrAssigned;
  }
  // AI Studio weekly report (20270308000100): Team Lead -> the Super Admin; the database checks the caller
  weeklyWeek(weekStart: string) { return this.rpc<AiStudioWeeklyWeek>('ai_studio_weekly_report_get', { p_week_start: weekStart }); }
  weeklySave(i: { weekStart: string; completedWork?: string | null; pendingWork?: string | null; achievements?: string | null; challenges?: string | null; remarks?: string | null; submit: boolean }) {
    return this.rpc<AiStudioWeeklyReport>('ai_studio_weekly_report_save', {
      p_week_start: i.weekStart, p_completed: i.completedWork ?? null, p_pending: i.pendingWork ?? null, p_achievements: i.achievements ?? null,
      p_challenges: i.challenges ?? null, p_remarks: i.remarks ?? null, p_submit: i.submit
    });
  }
  weeklyList(weekStart: string | null, status: string | null) { return this.rpc<AiStudioWeeklyReport[]>('ai_studio_weekly_reports_list', { p_week_start: weekStart, p_status: status }); }
  weeklyOpen(id: string) { return this.rpc<AiStudioWeeklyReport>('ai_studio_weekly_report_open', { p_id: id }); }
  weeklyReview(id: string, decision: string, comment: string | null) {
    return this.rpc<AiStudioWeeklyReport>('ai_studio_weekly_report_review', { p_id: id, p_decision: decision, p_comment: comment });
  }
  taskReports(taskId: string) { return this.rpc<AiStudioTaskReportEntry[]>('ai_studio_task_reports', { p_task: taskId }); }
  report(id: string) { return this.rpc<AiStudioReportDetail>('ai_studio_report_get', { p_id: id }); }
  saveReport(id: string | null, i: { projectId: string; taskId?: string | null; reportDate: string; workCompleted?: string | null; workInProgress?: string | null; pendingWork?: string | null; blockers?: string | null; remarks?: string | null; submit: boolean }) {
    return this.rpc<AiStudioReportDetail>('ai_studio_report_save', {
      p_id: id, p_project: i.projectId, p_task: i.taskId ?? null, p_date: i.reportDate, p_work_completed: i.workCompleted ?? null,
      p_work_in_progress: i.workInProgress ?? null, p_pending_work: i.pendingWork ?? null, p_blockers: i.blockers ?? null, p_remarks: i.remarks ?? null, p_submit: i.submit
    });
  }
  async deleteDraft(id: string) { await this.rpc<null>('ai_studio_report_delete_draft', { p_id: id }); }
  reviewReport(id: string, decision: string, comment?: string | null) {
    return this.rpc<AiStudioReportDetail>('ai_studio_report_review', { p_report: id, p_decision: decision, p_comment: comment ?? null });
  }
  leadEditReport(id: string, e: { workCompleted?: string | null; workInProgress?: string | null; pendingWork?: string | null; blockers?: string | null; remarks?: string | null; reason: string }) {
    return this.rpc<AiStudioReportDetail>('ai_studio_report_lead_edit', {
      p_report: id, p_work_completed: e.workCompleted ?? null, p_work_in_progress: e.workInProgress ?? null, p_pending_work: e.pendingWork ?? null,
      p_blockers: e.blockers ?? null, p_remarks: e.remarks ?? null, p_reason: e.reason
    });
  }
}
