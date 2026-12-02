import type { InternManager, InternshipDetail, InternshipList, InternshipRow, InternTypeResult, TeamMemberList } from '../../shared/internships.js';
import { employeeKeySchema, internManagerSchema, internshipCompleteSchema, internshipConfirmSchema, teamMembersQuerySchema, internshipDatesSchema, internshipExtendSchema, internshipListQuerySchema,
  internshipReviewSchema, internTypeSchema } from '../../shared/internships.js';
import { runHrEmailDispatch } from '../automations/hrDispatcher.js';
import { parse } from '../http/validate.js';
import type { InternshipRepository } from '../repositories/InternshipRepository.js';

/**
 * Intern management: validates the request; the database decides (only the named HR members) and queues the internship e-mails. After an action
 * that queues one (dates, extension, completion) the queue is sent at once through the existing HR dispatcher, so the intern does not wait for the
 * next scheduled run; when sending is not possible now, the e-mail stays queued and goes out with that run.
 */
export class InternshipService {
  constructor(
    private readonly repo: InternshipRepository,
    private readonly sendQueued: () => Promise<unknown> = () => runHrEmailDispatch({ limit: 20, budgetMs: 8_000 })
  ) {}

  private async thenSend<T>(p: Promise<T>): Promise<T> {
    const out = await p;
    try { await this.sendQueued(); } catch (err) {
      console.error(JSON.stringify({ level: 'warn', msg: 'internship e-mail send deferred to the scheduled run', error: (err as Error)?.message ?? 'unknown' }));
    }
    return out;
  }

  access(): Promise<{ allowed: boolean }> { return this.repo.access(); }
  list(query: unknown): Promise<InternshipList> { return this.repo.list(parse(internshipListQuerySchema, query ?? {})); }
  detail(key: string): Promise<InternshipDetail> { return this.repo.detail(parse(employeeKeySchema, key)); }
  setType(body: unknown): Promise<InternTypeResult> {
    const i = parse(internTypeSchema, body);
    return this.repo.setType(i.employeeKey, i.type);
  }
  setDates(body: unknown): Promise<InternshipRow> {
    const i = parse(internshipDatesSchema, body);
    return this.thenSend(this.repo.setDates(i.employeeKey, i.joiningDate, i.dueDate ?? null, i.reason || null));
  }
  extend(key: string, body: unknown): Promise<InternshipRow> {
    const i = parse(internshipExtendSchema, body);
    return this.thenSend(this.repo.extend(parse(employeeKeySchema, key), i.newDueDate, i.reason));
  }
  review(key: string, body: unknown): Promise<InternshipRow> {
    const i = parse(internshipReviewSchema, body);
    return this.repo.review(parse(employeeKeySchema, key), i.reviewStatus, i.notes || null);
  }
  complete(key: string, body: unknown): Promise<InternshipRow> {
    const i = parse(internshipCompleteSchema, body ?? {});
    return this.thenSend(this.repo.complete(parse(employeeKeySchema, key), i.notes || null));
  }
  // Team Members and Confirm (20270324000100): Confirm and a retry queue e-mails, so the queue is sent at once as well
  teamMembers(query: unknown): Promise<TeamMemberList> { return this.repo.teamMembers(parse(teamMembersQuerySchema, query ?? {})); }
  confirm(key: string, body: unknown): Promise<InternshipRow> {
    const i = parse(internshipConfirmSchema, body ?? {});
    return this.thenSend(this.repo.confirm(parse(employeeKeySchema, key), i.notes || null));
  }
  retryEmail(key: string): Promise<InternshipRow> { return this.thenSend(this.repo.retryEmail(parse(employeeKeySchema, key))); }
  managers(): Promise<InternManager[]> { return this.repo.managers(); }
  setManager(body: unknown): Promise<InternManager[]> {
    const i = parse(internManagerSchema, body);
    return this.repo.setManager(i.profileId, i.allowed);
  }
}
