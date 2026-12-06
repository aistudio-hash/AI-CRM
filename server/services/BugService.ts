import type { DevBug, DevBugAccess, DevBugList, DevBugProject, DevBugRow, DevBugSlaSettings, DevTeamMember } from '../../shared/contracts.js';
import {
  bugAssignSchema, bugCommentSchema, bugDuplicateSchema, bugSlaSettingsSchema, bugTaskCreateSchema, bugTaskLinkSchema, bugTriageSchema, bugFollowUpSchema, bugListQuerySchema, bugMyListQuerySchema, bugProgressUpdateSchema, bugReplySchema, bugStatusSchema, bugSubmitSchema, devTeamSetSchema, uuidSchema
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { BugRepository } from '../repositories/BugRepository.js';

/**
 * Bugs for the Developers team (migration 20270122000300). The database decides who may do what from the caller's own login: an employee
 * reports and follows their own bugs; only the developers on the list open the Bugs section, and all of them (the Team Lead, Ashish Sinha,
 * Siddhesh Shinde) see and work on every bug together (20270312000400: no mandatory assignee); the Super Admin keeps the list. This layer only validates. Files use the existing issue upload / download routes.
 */
export class BugService {
  constructor(private readonly repo: BugRepository) {}
  access(): Promise<DevBugAccess> { return this.repo.access(); }
  submit(body: unknown): Promise<DevBug> { return this.repo.submit(parse(bugSubmitSchema, body)); }
  mine(query?: unknown): Promise<DevBugRow[]> { return this.repo.mine(parse(bugMyListQuerySchema, query ?? {})); }
  followUp(id: string, body: unknown): Promise<DevBug> {
    const i = parse(bugFollowUpSchema, body);
    return this.repo.followUp(parse(uuidSchema, id), i.message, i.attachmentIds);
  }
  reply(id: string, body: unknown): Promise<DevBug> {
    const i = parse(bugReplySchema, body);
    return this.repo.reply(parse(uuidSchema, id), i.message, i.requestInfo);
  }
  myDetail(id: string): Promise<DevBug> { return this.repo.myDetail(parse(uuidSchema, id)); }
  list(query: unknown): Promise<DevBugList> { return this.repo.list(parse(bugListQuerySchema, query ?? {})); }
  detail(id: string): Promise<DevBug> { return this.repo.detail(parse(uuidSchema, id)); }
  assign(id: string, body: unknown): Promise<DevBug> { return this.repo.assign(parse(uuidSchema, id), parse(bugAssignSchema, body).developerId); }
  setStatus(id: string, body: unknown): Promise<DevBug> {
    const i = parse(bugStatusSchema, body);
    return this.repo.setStatus(parse(uuidSchema, id), i.status, i.note, i.expectedVersion);
  }
  addUpdate(id: string, body: unknown): Promise<DevBug> { return this.repo.addUpdate(parse(uuidSchema, id), parse(bugProgressUpdateSchema, body)); }
  comment(id: string, body: unknown): Promise<DevBug> { return this.repo.comment(parse(uuidSchema, id), parse(bugCommentSchema, body).note); }
  team(): Promise<DevTeamMember[]> { return this.repo.team(); }
  /** 20270412000700 */
  projects(): Promise<DevBugProject[] | null> { return this.repo.projects(); }
  triage(id: string, body: unknown): Promise<DevBug> { return this.repo.triage(parse(uuidSchema, id), parse(bugTriageSchema, body)); }
  markDuplicate(id: string, body: unknown): Promise<DevBug> { return this.repo.markDuplicate(parse(uuidSchema, id), parse(bugDuplicateSchema, body)); }
  /** 20270412000800 */
  linkTask(id: string, body: unknown): Promise<DevBug> { return this.repo.linkTask(parse(uuidSchema, id), parse(bugTaskLinkSchema, body)); }
  unlinkTask(id: string, taskId: string): Promise<DevBug> { return this.repo.unlinkTask(parse(uuidSchema, id), parse(uuidSchema, taskId)); }
  createTask(id: string, body: unknown): Promise<DevBug> { return this.repo.createTask(parse(uuidSchema, id), parse(bugTaskCreateSchema, body)); }
  /** 20270412000900: the reply targets and working hours */
  slaSettings(): Promise<DevBugSlaSettings | null> { return this.repo.slaSettings(); }
  saveSlaSettings(body: unknown): Promise<DevBugSlaSettings> { return this.repo.saveSlaSettings(parse(bugSlaSettingsSchema, body)); }
  setTeam(body: unknown): Promise<DevTeamMember[]> {
    const i = parse(devTeamSetSchema, body);
    return this.repo.setTeam(i.profileId, i.member, i.lead);
  }
}
