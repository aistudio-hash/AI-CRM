import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  RecruiterTalentPool, PartnerRequest, PartnerRequestPage,
  InterviewProposal, RecruiterInterviewProposals, RecruiterInterviewRequests,
  RecruiterApplicationDetail, RecruiterApplicationPage, RecruiterCall, RecruiterCallLists, RecruiterContext, RecruiterDecisionListItem, RecruiterDecisionResult,
  RecruiterFilterOptions, RecruiterInterview, RecruiterInterviewListItem, RecruiterOverview, RecruiterPerson, RecruiterAssessmentReview, RecruiterPipeline, RecruiterQuestionSet, RecruiterReports,
  RecruiterVacancy, RecruiterVacancyDetail, RecruitmentEmailRecord
} from '../../shared/contracts.js';
import type { RecruiterFilters } from '../../shared/validation.js';
import { unwrap } from '../repositories/base.js';

/**
 * The HR Recruiter workspace. Every call is one database function that works out from the caller's own login what they may see and do (their
 * vacancies, their applications; HR leadership: all). Nothing here names a role or trusts an id for authorization.
 */
export class RecruiterRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  context() { return this.rpc<RecruiterContext>('recruiter_context'); }
  directory() { return this.rpc<RecruiterPerson[]>('recruiter_directory'); }
  filterOptions() { return this.rpc<RecruiterFilterOptions>('recruiter_filter_options'); }
  overview(filters: Omit<RecruiterFilters, 'page' | 'pageSize'>) { return this.rpc<RecruiterOverview>('recruiter_overview', { p_filters: filters }); }
  vacancies(status?: string, department?: string) {
    // the department argument exists from migration 20261227000200; without it, the older one-argument call keeps working
    return this.rpc<RecruiterVacancy[]>('recruiter_vacancies', department ? { p_status: status ?? null, p_department: department } : { p_status: status ?? null });
  }
  saveVacancy(data: Record<string, unknown>) { return this.rpc<RecruiterVacancy>('recruiter_vacancy_save', { p_data: data }); }
  vacancy(id: string) { return this.rpc<RecruiterVacancyDetail>('recruiter_vacancy', { p_id: id }); }
  assignVacancy(id: string, recruiter: string | null) { return this.rpc<RecruiterVacancy>('recruiter_vacancy_assign', { p_id: id, p_recruiter: recruiter }); }
  vacancyStatus(id: string, status: string, note?: string) { return this.rpc<RecruiterVacancy>('recruiter_vacancy_status', { p_id: id, p_status: status, p_note: note ?? null }); }
  applications(f: RecruiterFilters) {
    const { page, pageSize, ...filters } = f;
    return this.rpc<RecruiterApplicationPage>('recruiter_applications', { p_filters: filters, p_page: page, p_size: pageSize });
  }
  pipeline(posting?: string) { return this.rpc<RecruiterPipeline>('recruiter_pipeline', { p_posting: posting ?? null }); }
  application(id: string) { return this.rpc<RecruiterApplicationDetail>('recruiter_application', { p_id: id }); }
  addNote(id: string, kind: string, body: string) { return this.rpc<RecruiterApplicationDetail['notes'][number]>('recruiter_note_add', { p_application: id, p_kind: kind, p_body: body }); }
  stage(id: string, action: string, comment?: string) { return this.rpc<{ applicationId: string; stage: string }>('recruiter_stage', { p_application: id, p_action: action, p_comment: comment ?? null }); }
  tests() { return this.rpc<{ id: string; title: string; durationMinutes: number; passPercent: number; questions: number }[]>('recruiter_tests'); }
  invite(id: string, test: string, until: string) { return this.rpc<{ id: string; alreadyInvited: boolean }>('recruiter_assessment_invite', { p_application: id, p_test: test, p_until: until }); }
  assessmentReview(id: string) { return this.rpc<RecruiterAssessmentReview[]>('recruiter_assessment_review', { p_application: id }); }
  questionBank(archived: boolean) { return this.rpc<RecruiterQuestionSet[]>('recruiter_question_bank', { p_archived: archived }); }
  saveQuestionSet(data: unknown) { return this.rpc<{ id: string; questions: number }>('recruiter_question_set_save', { p_data: data }); }
  archiveQuestionSet(id: string, archived: boolean) { return this.rpc<{ id: string; archived: boolean }>('recruiter_question_set_archive', { p_id: id, p_archived: archived }); }
  calls() { return this.rpc<RecruiterCallLists>('recruiter_calls'); }
  saveCall(id: string, data: unknown) { return this.rpc<RecruiterCall>('recruiter_call_save', { p_application: id, p_data: data }); }
  interviews() { return this.rpc<{ items: RecruiterInterviewListItem[] }>('recruiter_interviews'); }
  interviewRequests() { return this.rpc<RecruiterInterviewRequests>('recruiter_interview_requests'); }
  // p_kind is sent only when a kind is chosen, so this works before migration 20270509000200 is run
  talentPool(search: string | null, page: number, kind?: string) { return this.rpc<RecruiterTalentPool>('recruiter_talent_pool', { p_search: search, p_page: page, ...(kind ? { p_kind: kind } : {}) }); }
  partnerRequests(status: string | null, search: string | null, page: number) { return this.rpc<PartnerRequestPage>('partner_requests_list', { p_status: status, p_search: search, p_page: page }); }
  updatePartnerRequest(id: string, status: string, note?: string) { return this.rpc<PartnerRequest>('partner_request_update', { p_id: id, p_status: status, p_note: note ?? null }); }
  interviewProposals(id: string) { return this.rpc<RecruiterInterviewProposals>('recruiter_interview_proposals', { p_application: id }); }
  proposeInterview(id: string, data: unknown) { return this.rpc<InterviewProposal>('recruiter_interview_propose', { p_application: id, p_data: data }); }
  replyInterview(id: string, action: string, data: unknown) { return this.rpc<InterviewProposal>('recruiter_interview_reply', { p_proposal: id, p_action: action, p_data: data }); }
  saveInterview(id: string, data: unknown) { return this.rpc<RecruiterInterview>('recruiter_interview_save', { p_application: id, p_data: data }); }
  decide(id: string, decision: string, category?: string, reason?: string) {
    return this.rpc<RecruiterDecisionResult>('recruiter_decide', { p_application: id, p_decision: decision, p_category: category ?? null, p_reason: reason ?? null });
  }
  correctDecision(id: string, decision: string, reason: string) { return this.rpc<RecruiterDecisionResult>('recruiter_decision_correct', { p_application: id, p_decision: decision, p_reason: reason }); }
  decisions(view: string) { return this.rpc<RecruiterDecisionListItem[]>('recruiter_decisions_list', { p_view: view }); }
  reports(filters: Omit<RecruiterFilters, 'page' | 'pageSize'>) { return this.rpc<RecruiterReports>('recruiter_reports', { p_filters: filters }); }
  // technical, Super Admin only (no screen)
  emailRecords(status?: string, limit = 50) { return this.rpc<RecruitmentEmailRecord[]>('recruitment_email_admin_list', { p_status: status ?? null, p_limit: limit }); }
  emailRequeue(id: string) { return this.rpc<{ id: string; status: string }>('recruitment_email_admin_requeue', { p_id: id }); }
}
