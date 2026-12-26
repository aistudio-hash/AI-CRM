import { z } from 'zod';
import type {
  AiStudioTaskDeleteResult, AiStudioAssignees, AiStudioTaskCreated, AiStudioTaskTicket, AiStudioProjectDetailsSaved, AiStudioTypeRule, AiStudioBlocker, AiStudioChecklistItem, AiStudioTaskPersonChange, AiStudioTaskNoteSaved, AiStudioTaskLinked, AiStudioHandoverSaved, AiStudioKbLink, AiStudioPage, AiStudioLearningSummary, AiStudioLearning, AiStudioKbSaved, AiStudioLearningSaved, AiStudioArchived,
  AiStudioPlan, AiStudioMilestone, AiStudioSprint, AiStudioTaskPlan, AiStudioBoard, AiStudioCapacity, AiStudioTaskReviews, AiStudioTaskSignoff, AiStudioTaskTests, AiStudioTestTemplate, AiStudioTestTemplates,
  AiStudioProjectReleases, AiStudioRelease,
  AiStudioDailyReportOptions, AiStudioDailyReportPreview, AiStudioHrAccess, AiStudioHrAssigned, AiStudioHrPerformance, AiStudioHrReview, AiStudioDeadlines, AiStudioHome, AiStudioOverview, AiStudioPerson, AiStudioProject, AiStudioReportContext, AiStudioReportDetail,
  AiStudioReportPage, AiStudioTask, AiStudioTaskDetail, AiStudioTaskPage, AiStudioTaskReportEntry, AiStudioWeeklyReport, AiStudioWeeklyWeek,
  AiStudioWorkSummaryPeriod, AiStudioScorecardPolicies, AiStudioScorecardPolicy, AiStudioScorecardPreview, AiStudioMyPerformance, AiStudioPerformanceAnswered,
  AiStudioCommandCentre, AiStudioAttentionPage, AiStudioProjectView, AiStudioPersonView
} from '../../shared/contracts.js';
import {
  aiStudioDailyReportOptionsQuerySchema, aiStudioDailyReportPreviewSchema, aiStudioHrPerformanceQuerySchema, aiStudioHrViewerSchema, aiStudioHrAssignSchema, aiStudioHrReviewSchema, aiStudioDailyReportSchema, aiStudioAssignLeadSchema, aiStudioProjectAssignSchema, aiStudioReportLeadEditSchema, aiStudioProjectSchema, aiStudioSetLeadSchema, aiStudioReportReviewSchema, aiStudioReportSchema, aiStudioReportsQuerySchema, aiStudioTaskCreateSchema,
  aiStudioTaskCreateFullSchema, aiStudioTaskDetailsSchema, aiStudioTaskRefSchema, aiStudioProjectDetailsSchema,
  aiStudioTaskMoveSchema, aiStudioTaskReassignSchema, aiStudioTaskCancelSchema, aiStudioTaskRestoreSchema, aiStudioTypeRuleSchema, AI_STUDIO_TASK_TYPES,
  aiStudioTaskPersonSchema, aiStudioChecklistAddSchema, aiStudioChecklistSetSchema, aiStudioBlockerRaiseSchema, aiStudioBlockerResolveSchema, aiStudioTaskNoteSchema, aiStudioHandoverSchema, aiStudioKbLinkSchema, aiStudioKbQuerySchema, aiStudioLearningSchema, aiStudioLearningQuerySchema,
  aiStudioTaskLinkSchema, aiStudioSubtaskCreateSchema, aiStudioTaskParentSchema,
  aiStudioMilestoneSchema, aiStudioMilestoneStatusSchema, aiStudioSprintSchema, aiStudioSprintStartSchema, aiStudioSprintCloseSchema, aiStudioTaskPlanSchema, aiStudioBoardQuerySchema, aiStudioWorkloadQuerySchema, aiStudioWorkloadSettingsSchema, aiStudioBacklogAddSchema, aiStudioBacklogAssignSchema,
  aiStudioReviewSubmitSchema, aiStudioReviewDecisionSchema, aiStudioQaDecisionSchema, aiStudioCompletionRequestSchema, aiStudioCompletionDecisionSchema,
  aiStudioReleaseSchema, aiStudioReleaseItemSchema, aiStudioReleaseEventSchema,
  aiStudioWorkSummaryQuerySchema, aiStudioScorecardDraftSchema, aiStudioScorecardPreviewQuerySchema, aiStudioPerformanceAnswerSchema, aiStudioAttentionQuerySchema,
  aiStudioTestCaseAddSchema, aiStudioTestCaseUpdateSchema, aiStudioTestCaseRemoveSchema, aiStudioTestCasesFromTemplateSchema, aiStudioTestRunSchema, aiStudioTestTemplateSchema,
  aiStudioTaskEditSchema, aiStudioTasksQuerySchema, aiStudioLeaveQuerySchema, aiStudioTaskUpdateSchema, aiStudioWeeklyListQuerySchema, aiStudioWeeklyQuerySchema, aiStudioWeeklyReviewSchema, aiStudioWeeklySaveSchema, uuidSchema
} from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { AiStudioRepository } from '../repositories/AiStudioRepository.js';

/**
 * AI Studio. The browser sends what a person types (a project, a task, a report, a decision) and nothing about who they are: the database works the
 * role, the Team Lead and the reviewer out from the login and refuses what is not theirs. The same schemas validate the forms.
 */
export class AiStudioService {
  constructor(private readonly repo: AiStudioRepository) {}

  overview(): Promise<AiStudioOverview> { return this.repo.overview(); }
  /** The Team Member's and Team Lead's Home (null before migration 20270414000100 is run). */
  home(): Promise<AiStudioHome | null> { return this.repo.home(); }
  people(): Promise<AiStudioPerson[]> { return this.repo.people(); }

  projects(): Promise<AiStudioProject[]> { return this.repo.projects(); }
  leaveList(query: unknown) { return this.repo.leaveList(parse(aiStudioLeaveQuerySchema, query)); }
  deadlines(): Promise<AiStudioDeadlines> { return this.repo.deadlines(); }
  createProject(body: unknown) { return this.repo.saveProject(null, parse(aiStudioProjectSchema, body)); }
  updateProject(id: string, body: unknown) { return this.repo.saveProject(parse(uuidSchema, id), parse(aiStudioProjectSchema, body)); }
  assignProject(projectId: string, body: unknown) {
    const { profileId, assign } = parse(aiStudioProjectAssignSchema, body);
    return this.repo.assignProject(parse(uuidSchema, projectId), profileId, assign);
  }

  assignLead(body: unknown) { const { memberIds, leadId } = parse(aiStudioAssignLeadSchema, body); return this.repo.assignLead(memberIds, leadId); }
  setLead(memberId: string, body: unknown) { return this.repo.setLead(parse(uuidSchema, memberId), parse(aiStudioSetLeadSchema, body).leadId); }

  tasks(query: unknown): Promise<AiStudioTaskPage> { return this.repo.tasks(parse(aiStudioTasksQuerySchema, query)); }
  task(id: string): Promise<AiStudioTaskDetail> { return this.repo.task(parse(uuidSchema, id)); }
  /** The earlier form keeps its exact path; a form with the structured fields or a request key (20270414000200) goes through ai_studio_task_create. */
  assignTask(body: unknown): Promise<AiStudioTask | AiStudioTaskCreated> {
    const input = parse(aiStudioTaskCreateFullSchema, body);
    const extra = Object.entries(input).some(([k, v]) => v !== undefined && !(k in aiStudioTaskCreateSchema.shape));
    return extra ? this.repo.createTask(input) : this.repo.assignTask(parse(aiStudioTaskCreateSchema, body));
  }
  saveTaskDetails(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.saveTaskDetails(parse(uuidSchema, id), parse(aiStudioTaskDetailsSchema, body)); }
  /** null: the database has not run 20270414000200 (the screen then opens by uuid only). */
  resolveTask(ref: string): Promise<{ id: string } | null> { return this.repo.resolveTask(parse(aiStudioTaskRefSchema, ref)); }
  moveTask(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.moveTask(parse(uuidSchema, id), parse(aiStudioTaskMoveSchema, body)); }
  // 20270415002300 (D14)
  cancelTask(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.cancelTask(parse(uuidSchema, id), parse(aiStudioTaskCancelSchema, body)); }
  restoreTask(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.restoreTask(parse(uuidSchema, id), parse(aiStudioTaskRestoreSchema, body ?? {})); }
  reassignTask(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.reassignTask(parse(uuidSchema, id), parse(aiStudioTaskReassignSchema, body)); }
  typeRules(): Promise<AiStudioTypeRule[] | null> { return this.repo.typeRules(); }
  saveTypeRule(type: string, body: unknown): Promise<AiStudioTypeRule> {
    return this.repo.saveTypeRule(parse(z.enum(AI_STUDIO_TASK_TYPES), type), parse(aiStudioTypeRuleSchema, body));
  }
  // 20270414000400: the people on a task, its checklist, blockers and notes
  addTaskPerson(id: string, body: unknown): Promise<AiStudioTaskPersonChange> { return this.repo.addTaskPerson(parse(uuidSchema, id), parse(aiStudioTaskPersonSchema, body)); }
  removeTaskPerson(id: string, profileId: string, role: string): Promise<AiStudioTaskPersonChange> {
    return this.repo.removeTaskPerson(parse(uuidSchema, id), parse(aiStudioTaskPersonSchema, { profileId, role }));
  }
  addChecklistItem(id: string, body: unknown): Promise<AiStudioChecklistItem> { return this.repo.addChecklistItem(parse(uuidSchema, id), parse(aiStudioChecklistAddSchema, body)); }
  setChecklistItem(itemId: string, body: unknown): Promise<AiStudioChecklistItem> {
    return this.repo.setChecklistItem(parse(uuidSchema, itemId), parse(aiStudioChecklistSetSchema, body).done);
  }
  removeChecklistItem(itemId: string): Promise<{ removed: boolean }> { return this.repo.removeChecklistItem(parse(uuidSchema, itemId)); }
  raiseBlocker(id: string, body: unknown): Promise<AiStudioBlocker> { return this.repo.raiseBlocker(parse(uuidSchema, id), parse(aiStudioBlockerRaiseSchema, body)); }
  resolveBlocker(blockerId: string, body: unknown): Promise<AiStudioBlocker> {
    return this.repo.resolveBlocker(parse(uuidSchema, blockerId), parse(aiStudioBlockerResolveSchema, body ?? {}));
  }
  addTaskNote(id: string, body: unknown): Promise<AiStudioTaskNoteSaved> { return this.repo.addTaskNote(parse(uuidSchema, id), parse(aiStudioTaskNoteSchema, body)); }
  addHandover(id: string, body: unknown): Promise<AiStudioHandoverSaved> { return this.repo.addHandover(parse(uuidSchema, id), parse(aiStudioHandoverSchema, body)); }
  tasksHelping(): Promise<AiStudioTask[] | null> { return this.repo.tasksHelping(); }
  linkTask(id: string, body: unknown): Promise<AiStudioTaskLinked> { return this.repo.linkTask(parse(uuidSchema, id), parse(aiStudioTaskLinkSchema, body)); }
  unlinkTask(linkId: string): Promise<{ removed: boolean }> { return this.repo.unlinkTask(parse(uuidSchema, linkId)); }
  taskTickets(id: string): Promise<AiStudioTaskTicket[] | null> { return this.repo.taskTickets(parse(uuidSchema, id)); }
  createSubtask(parentId: string, body: unknown): Promise<AiStudioTaskCreated> {
    return this.repo.createSubtask(parse(uuidSchema, parentId), parse(aiStudioSubtaskCreateSchema, body));
  }
  setTaskParent(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.setTaskParent(parse(uuidSchema, id), parse(aiStudioTaskParentSchema, body).parentId); }
  // 20270414000900: milestones and sprints (who may plan is the database's: the Managing Director, the Department Head, the project's lead)
  plan(projectId: string): Promise<AiStudioPlan | null> { return this.repo.plan(parse(uuidSchema, projectId)); }
  // 20270414001000: the project board (the cards and the moves each reader may make are the database's)
  board(projectId: string, query: unknown): Promise<AiStudioBoard | null> { return this.repo.board(parse(uuidSchema, projectId), parse(aiStudioBoardQuerySchema, query)); }
  // 20270414001100: workload and capacity (whom the caller sees is the database's; the hours of a day are the Managing Director's)
  workload(query: unknown): Promise<AiStudioCapacity | null> { return this.repo.workload(parse(aiStudioWorkloadQuerySchema, query)); }
  // 20270414001200: the backlog without an assignee (who may add and give is the database's)
  addBacklog(projectId: string, body: unknown): Promise<AiStudioTaskCreated> { return this.repo.addBacklog(parse(uuidSchema, projectId), parse(aiStudioBacklogAddSchema, body)); }
  assignBacklog(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.assignBacklog(parse(uuidSchema, id), parse(aiStudioBacklogAssignSchema, body)); }
  // Phase 5a (20270414001300): code review rounds
  taskReviews(id: string): Promise<AiStudioTaskReviews | null> { return this.repo.taskReviews(parse(uuidSchema, id)); }
  submitReview(id: string, body: unknown): Promise<AiStudioTaskReviews> { return this.repo.submitReview(parse(uuidSchema, id), parse(aiStudioReviewSubmitSchema, body)); }
  decideReview(reviewId: string, body: unknown): Promise<AiStudioTaskReviews> { return this.repo.decideReview(parse(uuidSchema, reviewId), parse(aiStudioReviewDecisionSchema, body)); }
  // Phase 5d (20270414001600): the QA decision, the completion and the definition of done (who decides and whether it is done: the database)
  // 20270415001700: release records (who may do what is the database's)
  releases(projectId: string): Promise<AiStudioProjectReleases | null> { return this.repo.releases(parse(uuidSchema, projectId)); }
  createRelease(body: unknown): Promise<AiStudioRelease> {
    const i = parse(aiStudioReleaseSchema, body);
    if (!i.projectId) throw new AppError('VALIDATION_ERROR', 'Choose the project of the release.');
    return this.repo.saveRelease(null, i);
  }
  updateRelease(id: string, body: unknown): Promise<AiStudioRelease> {
    const i = parse(aiStudioReleaseSchema, body);
    return this.repo.saveRelease(parse(uuidSchema, id), { ...i, projectId: undefined });
  }
  addReleaseItem(id: string, body: unknown): Promise<AiStudioRelease> { return this.repo.addReleaseItem(parse(uuidSchema, id), parse(aiStudioReleaseItemSchema, body)); }
  removeReleaseItem(id: string, body: unknown): Promise<AiStudioRelease> { return this.repo.removeReleaseItem(parse(uuidSchema, id), parse(aiStudioReleaseItemSchema, body)); }
  recordRelease(id: string, body: unknown): Promise<AiStudioRelease> { return this.repo.recordRelease(parse(uuidSchema, id), parse(aiStudioReleaseEventSchema, body)); }
  taskSignoff(id: string): Promise<AiStudioTaskSignoff | null> { return this.repo.taskSignoff(parse(uuidSchema, id)); }
  decideQa(id: string, body: unknown): Promise<AiStudioTaskSignoff> { return this.repo.decideQa(parse(uuidSchema, id), parse(aiStudioQaDecisionSchema, body)); }
  requestCompletion(id: string, body: unknown): Promise<AiStudioTaskSignoff> {
    return this.repo.requestCompletion(parse(uuidSchema, id), parse(aiStudioCompletionRequestSchema, body));
  }
  decideCompletion(reviewId: string, body: unknown): Promise<AiStudioTaskSignoff> {
    return this.repo.decideCompletion(parse(uuidSchema, reviewId), parse(aiStudioCompletionDecisionSchema, body));
  }
  // Phase 5b (20270414001400): test cases, test runs and test templates
  taskTests(id: string): Promise<AiStudioTaskTests | null> { return this.repo.taskTests(parse(uuidSchema, id)); }
  addTestCase(id: string, body: unknown): Promise<AiStudioTaskTests> { return this.repo.addTestCase(parse(uuidSchema, id), parse(aiStudioTestCaseAddSchema, body)); }
  updateTestCase(caseId: string, body: unknown): Promise<AiStudioTaskTests> { return this.repo.updateTestCase(parse(uuidSchema, caseId), parse(aiStudioTestCaseUpdateSchema, body)); }
  removeTestCase(caseId: string, body: unknown): Promise<AiStudioTaskTests> {
    return this.repo.removeTestCase(parse(uuidSchema, caseId), parse(aiStudioTestCaseRemoveSchema, body ?? {}).reason || null);
  }
  testCasesFromTemplate(id: string, body: unknown): Promise<AiStudioTaskTests> {
    return this.repo.testCasesFromTemplate(parse(uuidSchema, id), parse(aiStudioTestCasesFromTemplateSchema, body).templateId);
  }
  testCasesFromCriteria(id: string): Promise<AiStudioTaskTests> { return this.repo.testCasesFromCriteria(parse(uuidSchema, id)); }
  recordTestRun(id: string, body: unknown): Promise<AiStudioTaskTests> { return this.repo.recordTestRun(parse(uuidSchema, id), parse(aiStudioTestRunSchema, body)); }
  testTemplates(): Promise<AiStudioTestTemplates | null> { return this.repo.testTemplates(); }
  createTestTemplate(body: unknown): Promise<AiStudioTestTemplate> { return this.repo.saveTestTemplate(null, parse(aiStudioTestTemplateSchema, body)); }
  updateTestTemplate(templateId: string, body: unknown): Promise<AiStudioTestTemplate> {
    return this.repo.saveTestTemplate(parse(uuidSchema, templateId), parse(aiStudioTestTemplateSchema, body));
  }
  saveWorkloadSettings(body: unknown): Promise<{ hoursPerDay: number }> { return this.repo.saveWorkloadSettings(parse(aiStudioWorkloadSettingsSchema, body).hoursPerDay); }
  createMilestone(projectId: string, body: unknown): Promise<AiStudioMilestone> {
    const i = parse(aiStudioMilestoneSchema, body);
    return this.repo.saveMilestone({ projectId: parse(uuidSchema, projectId) }, { ...i, version: undefined });
  }
  updateMilestone(id: string, body: unknown): Promise<AiStudioMilestone> {
    const i = parse(aiStudioMilestoneSchema.refine(m => m.version !== undefined, { message: 'Reload the milestone and try again.', path: ['version'] }), body);
    return this.repo.saveMilestone({ id: parse(uuidSchema, id) }, i);
  }
  setMilestoneStatus(id: string, body: unknown): Promise<AiStudioMilestone> { return this.repo.setMilestoneStatus(parse(uuidSchema, id), parse(aiStudioMilestoneStatusSchema, body)); }
  createSprint(projectId: string, body: unknown): Promise<AiStudioSprint> {
    const i = parse(aiStudioSprintSchema, body);
    return this.repo.saveSprint({ projectId: parse(uuidSchema, projectId) }, { ...i, version: undefined });
  }
  updateSprint(id: string, body: unknown): Promise<AiStudioSprint> {
    const i = parse(aiStudioSprintSchema.refine(s => s.version !== undefined, { message: 'Reload the sprint and try again.', path: ['version'] }), body);
    return this.repo.saveSprint({ id: parse(uuidSchema, id) }, i);
  }
  startSprint(id: string, body: unknown): Promise<AiStudioSprint> { return this.repo.startSprint(parse(uuidSchema, id), parse(aiStudioSprintStartSchema, body).version); }
  closeSprint(id: string, body: unknown): Promise<AiStudioSprint> { return this.repo.closeSprint(parse(uuidSchema, id), parse(aiStudioSprintCloseSchema, body)); }
  taskPlan(id: string): Promise<AiStudioTaskPlan | null> { return this.repo.taskPlan(parse(uuidSchema, id)); }
  setTaskPlan(id: string, body: unknown): Promise<AiStudioTaskPlan> { return this.repo.setTaskPlan(parse(uuidSchema, id), parse(aiStudioTaskPlanSchema, body)); }
  saveProjectDetails(id: string, body: unknown): Promise<AiStudioProjectDetailsSaved> {
    return this.repo.saveProjectDetails(parse(uuidSchema, id), parse(aiStudioProjectDetailsSchema, body));
  }
  /** Who a task of this project can go to: the database works out the team, the assignment type and who is eligible (20270221000100). */
  assignees(projectId: string): Promise<AiStudioAssignees> { return this.repo.assignees(parse(uuidSchema, projectId)); }
  editTask(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.editTask(parse(uuidSchema, id), parse(aiStudioTaskEditSchema, body)); }
  /** The Team Lead who gave it or the Department Head (the database checks; the Managing Director's access is unchanged). */
  deleteTask(id: string): Promise<AiStudioTaskDeleteResult> { return this.repo.deleteTask(parse(uuidSchema, id)); }
  updateTask(id: string, body: unknown): Promise<AiStudioTask> { return this.repo.updateTask(parse(uuidSchema, id), parse(aiStudioTaskUpdateSchema, body)); }

  reportContext(): Promise<AiStudioReportContext> { return this.repo.reportContext(); }
  reports(query: unknown): Promise<AiStudioReportPage> { return this.repo.reports(parse(aiStudioReportsQuerySchema, query)); }
  report(id: string): Promise<AiStudioReportDetail> { return this.repo.report(parse(uuidSchema, id)); }
  createReport(body: unknown): Promise<AiStudioReportDetail> { return this.repo.saveReport(null, parse(aiStudioReportSchema, body)); }
  updateReport(id: string, body: unknown): Promise<AiStudioReportDetail> { return this.repo.saveReport(parse(uuidSchema, id), parse(aiStudioReportSchema, body)); }
  deleteDraft(id: string) { return this.repo.deleteDraft(parse(uuidSchema, id)); }
  reviewReport(id: string, body: unknown): Promise<AiStudioReportDetail> {
    const { decision, comment } = parse(aiStudioReportReviewSchema, body);
    return this.repo.reviewReport(parse(uuidSchema, id), decision, comment);
  }
  // HR's AI Studio Performance (20270302000100): who may open it is decided by the database, from the login
  hrAccess(): Promise<AiStudioHrAccess> { return this.repo.hrAccess(); }
  setHrViewer(body: unknown): Promise<AiStudioHrAccess> {
    const { profileId, allowed } = parse(aiStudioHrViewerSchema, body);
    return this.repo.setHrViewer(profileId, allowed);
  }
  hrPerformance(query: unknown): Promise<AiStudioHrPerformance> {
    const q = parse(aiStudioHrPerformanceQuerySchema, query);
    return this.repo.hrPerformance(q.from ?? null, q.to ?? null);
  }
  // HR's Daily Report Reviews (20270620000100): the database checks that the caller is one of the named HR employees or the Super Admin
  addHrReview(id: string, body: unknown): Promise<AiStudioHrReview[]> {
    const { note, clientRequestId } = parse(aiStudioHrReviewSchema, body);
    return this.repo.addHrReview(parse(uuidSchema, id), note, clientRequestId);
  }
  hrAssign(body: unknown): Promise<AiStudioHrAssigned> { return this.repo.hrAssign(parse(aiStudioHrAssignSchema, body)); }
  // the AI Studio weekly report (20270308000100): a Team Lead writes it for the Super Admin; nobody else reads it (the database decides)
  weeklyWeek(query: unknown): Promise<AiStudioWeeklyWeek> { return this.repo.weeklyWeek(parse(aiStudioWeeklyQuerySchema, query).weekStart); }
  weeklySave(body: unknown): Promise<AiStudioWeeklyReport> { return this.repo.weeklySave(parse(aiStudioWeeklySaveSchema, body)); }
  weeklyList(query: unknown): Promise<AiStudioWeeklyReport[]> {
    const q = parse(aiStudioWeeklyListQuerySchema, query ?? {});
    return this.repo.weeklyList(q.weekStart ?? null, q.status ?? null);
  }
  weeklyOpen(id: string): Promise<AiStudioWeeklyReport> { return this.repo.weeklyOpen(parse(uuidSchema, id)); }
  weeklyReview(id: string, body: unknown): Promise<AiStudioWeeklyReport> {
    const { decision, comment } = parse(aiStudioWeeklyReviewSchema, body);
    return this.repo.weeklyReview(parse(uuidSchema, id), decision, comment ?? null);
  }
  // the consolidated daily report (20270219000100): the browser sends dates and task ids only; the database checks every id and builds the work
  dailyReportOptions(query: unknown): Promise<AiStudioDailyReportOptions> { return this.repo.dailyReportOptions(parse(aiStudioDailyReportOptionsQuerySchema, query).date); }
  dailyReportPreview(body: unknown): Promise<AiStudioDailyReportPreview> {
    const { reportDate, taskIds } = parse(aiStudioDailyReportPreviewSchema, body);
    return this.repo.dailyReportPreview(reportDate, taskIds);
  }
  // 20270415002200: a work summary for a period (whose the caller may read is the database's); null before the migration
  workSummary(query: unknown): Promise<AiStudioWorkSummaryPeriod | null> { return this.repo.workSummary(parse(aiStudioWorkSummaryQuerySchema, query)); }
  // 20270415002400 (D7): the draft scorecard
  scorecardPolicies(): Promise<AiStudioScorecardPolicies | null> { return this.repo.scorecardPolicies(); }
  saveScorecardDraft(body: unknown): Promise<AiStudioScorecardPolicy> { return this.repo.saveScorecardDraft(parse(aiStudioScorecardDraftSchema, body)); }
  // 20270415002500 (D12): My Performance
  myPerformance(): Promise<AiStudioMyPerformance | null> { return this.repo.myPerformance(); }
  answerPerformance(id: string, body: unknown): Promise<AiStudioPerformanceAnswered> { return this.repo.answerPerformance(parse(uuidSchema, id), parse(aiStudioPerformanceAnswerSchema, body)); }
  // 20270415002600 (plan §24, D8): the Managing Director's command centre (the database refuses everyone else)
  commandCentre(): Promise<AiStudioCommandCentre | null> { return this.repo.commandCentre(); }
  // 20270415002900 (10b): the knowledge base and learnings; who sees and changes what is the database's
  kbList(query: unknown): Promise<AiStudioPage<AiStudioKbLink> | null> { return this.repo.kbList(parse(aiStudioKbQuerySchema, query)); }
  kbAdd(body: unknown): Promise<AiStudioKbSaved> { return this.repo.kbSave(null, parse(aiStudioKbLinkSchema, body)); }
  kbChange(id: string, body: unknown): Promise<AiStudioKbSaved> { return this.repo.kbSave(parse(uuidSchema, id), parse(aiStudioKbLinkSchema, body)); }
  kbArchive(id: string): Promise<AiStudioArchived> { return this.repo.kbArchive(parse(uuidSchema, id)); }
  learnings(query: unknown): Promise<AiStudioPage<AiStudioLearningSummary> | null> { return this.repo.learnings(parse(aiStudioLearningQuerySchema, query)); }
  learning(id: string): Promise<AiStudioLearning> { return this.repo.learning(parse(uuidSchema, id)); }
  learningAdd(body: unknown): Promise<AiStudioLearningSaved> { return this.repo.learningSave(null, parse(aiStudioLearningSchema, body)); }
  learningChange(id: string, body: unknown): Promise<AiStudioLearningSaved> { return this.repo.learningSave(parse(uuidSchema, id), parse(aiStudioLearningSchema, body)); }
  learningArchive(id: string): Promise<AiStudioArchived> { return this.repo.learningArchive(parse(uuidSchema, id)); }
  attention(query: unknown): Promise<AiStudioAttentionPage | null> { return this.repo.attention(parse(aiStudioAttentionQuerySchema, query)); }
  // 20270415002700: its project and person views
  projectView(id: string): Promise<AiStudioProjectView | null> { return this.repo.projectView(parse(uuidSchema, id)); }
  personView(id: string): Promise<AiStudioPersonView | null> { return this.repo.personView(parse(uuidSchema, id)); }
  scorecardPreview(query: unknown): Promise<AiStudioScorecardPreview | null> { return this.repo.scorecardPreview(parse(aiStudioScorecardPreviewQuerySchema, query)); }
  createDailyReport(body: unknown): Promise<AiStudioReportDetail> { return this.repo.saveDailyReport(null, parse(aiStudioDailyReportSchema, body)); }
  updateDailyReport(id: string, body: unknown): Promise<AiStudioReportDetail> { return this.repo.saveDailyReport(parse(uuidSchema, id), parse(aiStudioDailyReportSchema, body)); }
  /** A task's own part of the daily reports (for whoever may see the task). */
  taskReports(id: string): Promise<AiStudioTaskReportEntry[]> { return this.repo.taskReports(parse(uuidSchema, id)); }
  /** The Team Lead corrects a report waiting for their approval (the database checks that the caller is that reviewer). */
  leadEditReport(id: string, body: unknown): Promise<AiStudioReportDetail> { return this.repo.leadEditReport(parse(uuidSchema, id), parse(aiStudioReportLeadEditSchema, body)); }
}
