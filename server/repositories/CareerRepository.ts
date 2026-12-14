import { getServiceClient } from '../db/supabase.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  TalentPoolChoice,
  CareerApplication,
  CareerFile,
  CareerJob,
  CareerJobList,
  CareerProfile,
  CareerTest,
  CareerAttempt,
  CareerInterview,
  CareerStaffApplication,
  CareerEmployeePrefill,
  CandidateInterviewProposals,
  InterviewProposal,
  CareerOffer,
  CareerDocument,
  CareerTraining,
} from '../../shared/contracts.js';
import { unwrap } from './base.js';

export class CareerRepository {
  constructor(private readonly db: SupabaseClient) {}
  profile(data: unknown = null): Promise<CareerProfile> {
    return this.call('career_profile', { p_data: data });
  }
  jobs(
    page: number,
    search: string,
    filters: { team?: string; mode?: string; location?: string } = {},
  ): Promise<CareerJobList> {
    const args: Record<string, unknown> = { p_page: page, p_search: search };
    // Only send the filters that are set, so a plain list still works on a database that has not had the catalogue migration yet.
    if (filters.team) args.p_team = filters.team;
    if (filters.mode) args.p_mode = filters.mode;
    if (filters.location) args.p_location = filters.location;
    return this.call('career_jobs', args);
  }
  job(id: string): Promise<CareerJob> {
    return this.call('career_job', { p_id: id });
  }
  postings(data: unknown = null): Promise<CareerJob[]> {
    return this.call('hr_career_posting', { p_data: data });
  }
  files(): Promise<CareerFile[]> {
    return this.call('career_file', {});
  }
  file(id: string | null, data: unknown = null): Promise<CareerFile> {
    return this.call('career_file', { p_id: id, p_data: data });
  }
  apply(posting: string, resume: string): Promise<CareerApplication> {
    return this.call('career_apply', { p_posting: posting, p_resume: resume });
  }
  applications(): Promise<CareerApplication[]> {
    return this.call('career_applications', {});
  }
  tests(data: unknown = null): Promise<CareerTest[]> {
    return this.call('hr_career_tests', { p_data: data });
  }
  invite(
    application: string,
    test: string,
    until: string,
  ): Promise<CareerAttempt> {
    return this.call('hr_career_invite', {
      p_application: application,
      p_test: test,
      p_until: until,
    });
  }
  assessments(): Promise<CareerAttempt[]> {
    return this.call('career_assessment', {});
  }
  attempt(id: string, data: unknown = null): Promise<CareerAttempt> {
    return this.call('career_assessment', { p_id: id, p_data: data });
  }
  flagAttempt(id: string, kind: string): Promise<{ warnings: number; limit: number; submitted: boolean }> {
    return this.call('career_assessment_flag', { p_id: id, p_kind: kind });
  }
  staffApplications(
    page: number,
  ): Promise<{ items: CareerStaffApplication[]; total: number }> {
    return this.call('hr_career_applications', { p_page: page });
  }
  /** What the Employee Requests form starts from for a selected candidate (HR staff only; read only) */
  employeePrefill(application: string): Promise<CareerEmployeePrefill> {
    return this.call('hr_candidate_employee_prefill', { p_application: application });
  }
  stage(
    application: string,
    stage: string,
    version: number,
    message: string | null,
  ): Promise<null> {
    return this.call('hr_career_stage', {
      p_application: application,
      p_stage: stage,
      p_version: version,
      p_message: message,
    });
  }
  interview(application: string, data: unknown): Promise<CareerInterview> {
    return this.call('hr_career_interview', {
      p_application: application,
      p_data: data,
    });
  }
  /** Interview times proposed by the candidate and by HR (the candidate's own applications only) */
  interviewProposals(): Promise<CandidateInterviewProposals> {
    return this.call('career_interview_proposals', {});
  }
  proposeInterview(application: string, startsAt: string, note: string | null): Promise<InterviewProposal> {
    return this.call('career_interview_propose', { p_application: application, p_starts_at: startsAt, p_note: note });
  }
  replyInterview(proposal: string, action: string, startsAt: string | null, note: string | null): Promise<InterviewProposal> {
    return this.call('career_interview_reply', { p_proposal: proposal, p_action: action, p_starts_at: startsAt, p_note: note });
  }
  /** The talent pool choice: the candidate's own row only */
  talentPool(): Promise<TalentPoolChoice> {
    return this.call('career_talent_pool', {});
  }
  setTalentPool(data: unknown): Promise<TalentPoolChoice> {
    return this.call('career_talent_pool_set', { p_data: data });
  }
  /** A pool member's resume, for HR staff (the database checks the caller and that the candidate is in the pool) */
  talentResume(id: string): Promise<CareerFile> {
    return this.call('recruiter_talent_resume', { p_id: id });
  }
  interviews(): Promise<CareerInterview[]> {
    return this.call('career_interviews', {});
  }
  offers(): Promise<CareerOffer[]> {
    return this.call('career_offers', {});
  }
  offerReply(id: string, data: unknown): Promise<CareerOffer> {
    return this.call('career_offers', { p_id: id, p_data: data });
  }
  staffOffer(application: string, data: unknown): Promise<CareerOffer> {
    return this.call('hr_career_offer', {
      p_application: application,
      p_data: data,
    });
  }
  documents(): Promise<CareerDocument[]> {
    return this.call('career_documents', {});
  }
  document(id: string, file: string): Promise<CareerDocument> {
    return this.call('career_documents', { p_id: id, p_file: file });
  }
  staffDocument(application: string, data: unknown): Promise<CareerDocument[]> {
    return this.call('hr_career_documents', {
      p_application: application,
      p_data: data,
    });
  }
  training(): Promise<CareerTraining[]> {
    return this.call('career_training', {});
  }
  staffTraining(
    application: string,
    program: string | null,
    complete: boolean,
  ): Promise<unknown> {
    return this.call('hr_career_training', {
      p_application: application,
      p_program: program,
      p_complete: complete,
    });
  }
  withdraw(id: string): Promise<null> {
    return this.call('career_withdraw', { p_application: id });
  }
  trainingInvite(
    application: string,
    test: string,
    until: string,
    day: number,
  ): Promise<CareerAttempt> {
    return this.call('hr_career_training_invite', {
      p_application: application,
      p_test: test,
      p_until: until,
      p_day: day,
    });
  }
  notifications(): Promise<
    {
      id: string;
      application_id: string | null;
      kind: string;
      created_at: string;
    }[]
  > {
    return this.call('career_notifications', {});
  }
  async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return unwrap(await this.db.rpc(name, args)) as T;
  }
  /** Server-only completion after ownership and stored-content verification in the service. */
  async recordVerifiedFile(id: string, size: number, path: string): Promise<CareerFile> {
    return unwrap(await getServiceClient().rpc('career_file_verified', { p_id: id, p_size: size, p_path: path })) as CareerFile;
  }

}
