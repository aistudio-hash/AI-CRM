import type { SupabaseClient } from '@supabase/supabase-js';
import type { BugBoard, BugReportAccess, BugReportPage, DevBug, DevBugAccess, DevBugList, DevBugProject, DevBugRow, DevBugSlaSettings, DevTeamMember } from '../../shared/contracts.js';
import type { BugDuplicateInput, BugReportsListQuery, BugSlaSettingsInput, BugTaskCreateInput, BugTaskLinkInput, BugTriageInput } from '../../shared/validation.js';
import { unwrap } from './base.js';

/** What the database keeps next to a stored report file (the file itself is written by the server before this is recorded). */
export interface BugReportStoredFile { fileName: string; provider: string; bucket: string; path: string; reference: string | null; etag: string | null; size: number; sha256: string }
export interface BugReportFileRef { provider: 'SUPABASE' | 'R2'; bucket: string; path: string; sha256: string; size: number }

const TICKET_DETAILS = ['projectId', 'module', 'affectedUrl', 'expectedBehaviour', 'actualBehaviour', 'businessImpact', 'device', 'browser', 'os', 'environment', 'extraNotes'] as const;

/** Bugs for the Developers team (20270122000300): every call is a database function that checks the caller (reporter or developer). */
export class BugRepository {
  constructor(private readonly db: SupabaseClient) {}
  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }
  access() { return this.rpc<DevBugAccess>('bug_access'); }
  // an issue to the Developer Team with its category, priority and the affected department / employee (20270128000200)
  submit(i: { title: string; description: string; steps?: string | null; attachmentIds: string[]; clientRequestId: string; category: string; priority: string;
    affectedDepartmentId?: string | null; affectedEmployeeId?: string | null } & Partial<Record<(typeof TICKET_DETAILS)[number], string | null>>) {
    // 20270414000600: the optional details, sent only when given (a database without that migration ignores keys it does not read)
    const details = Object.fromEntries(TICKET_DETAILS.filter(k => i[k] != null).map(k => [k, i[k]]));
    return this.rpc<DevBug>('bug_report', { p: {
      title: i.title, description: i.description, steps: i.steps ?? null, attachmentIds: i.attachmentIds, clientRequestId: i.clientRequestId, category: i.category,
      priority: i.priority, affectedDepartmentId: i.affectedDepartmentId ?? null, affectedEmployeeId: i.affectedEmployeeId ?? null, ...details } });
  }
  /** 20270414000600: the applications a ticket may be about; null before that migration is run (the form then hides the details) */
  async projects(): Promise<DevBugProject[] | null> {
    const { data, error } = await this.db.rpc('bug_projects');
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return null;
    return unwrap({ data, error }) as DevBugProject[];
  }
  /** 20270414000600: triage and duplicates (the developer team's lead) */
  triage(id: string, i: BugTriageInput) {
    const { expectedVersion, ...p } = i;
    return this.rpc<DevBug>('bug_triage', { p_id: id, p, p_expected_version: expectedVersion ?? null });
  }
  markDuplicate(id: string, i: BugDuplicateInput) {
    return this.rpc<DevBug>('bug_mark_duplicate', { p_id: id, p_original: i.original, p_note: i.note ?? null, p_expected_version: i.expectedVersion ?? null });
  }
  /** 20270414000700: the tasks that do the work */
  linkTask(id: string, i: BugTaskLinkInput) { return this.rpc<DevBug>('bug_link_task', { p_bug: id, p_task: i.task, p_note: i.note ?? null }); }
  unlinkTask(id: string, taskId: string) { return this.rpc<DevBug>('bug_unlink_task', { p_bug: id, p_task: taskId }); }
  createTask(id: string, i: BugTaskCreateInput) { return this.rpc<DevBug>('bug_create_task', { p_bug: id, p: i }); }
  /** 20270414000800: the reply targets (developers and the Managing Director read; the Managing Director saves). null before the migration. */
  async slaSettings(): Promise<DevBugSlaSettings | null> {
    const { data, error } = await this.db.rpc('bug_sla_settings');
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return null;
    return unwrap({ data, error }) as DevBugSlaSettings | null;
  }
  saveSlaSettings(i: BugSlaSettingsInput) { return this.rpc<DevBugSlaSettings>('bug_sla_settings_save', { p: i }); }
  mine(q: { status?: string; search?: string } = {}) { return this.rpc<DevBugRow[]>('bug_my_list', { p_status: q.status ?? null, p_search: q.search || null }); }
  followUp(id: string, message: string, attachmentIds: string[]) { return this.rpc<DevBug>('bug_my_follow_up', { p_id: id, p_message: message, p_attachments: attachmentIds }); }
  reply(id: string, message: string, requestInfo: boolean) { return this.rpc<DevBug>('bug_dev_reply', { p_id: id, p_message: message, p_request_info: requestInfo }); }
  myDetail(id: string) { return this.rpc<DevBug>('bug_my_detail', { p_id: id }); }
  list(i: { status?: string; assignee?: string; search?: string; page: number; pageSize: number }) {
    return this.rpc<DevBugList>('bug_dev_list', {
      p_status: i.status ?? null, p_assignee: i.assignee ?? null, p_search: i.search || null, p_limit: i.pageSize, p_offset: (i.page - 1) * i.pageSize
    });
  }
  detail(id: string) { return this.rpc<DevBug>('bug_dev_detail', { p_id: id }); }
  assign(id: string, developerId: string | null) { return this.rpc<DevBug>('bug_dev_assign', { p_id: id, p_developer: developerId }); }
  /** expectedVersion (20270411000100) is sent only when given, so the call still works on a database without that migration */
  setStatus(id: string, status: string, note?: string | null, expectedVersion?: number | null) {
    return this.rpc<DevBug>('bug_dev_set_status', { p_id: id, p_status: status, p_note: note ?? null,
      ...(expectedVersion != null ? { p_expected_version: expectedVersion } : {}) });
  }
  /** "Add Progress Update" (20270312000400): any developer, any bug; the database records who made it */
  addUpdate(id: string, i: { work: string; status?: string | null; progress?: number | null; notes?: string | null; expectedVersion?: number | null; clientRequestId?: string | null }) {
    return this.rpc<DevBug>('bug_dev_add_update', { p_id: id, p_work: i.work, p_status: i.status ?? null, p_progress: i.progress ?? null, p_notes: i.notes ?? null,
      p_expected_version: i.expectedVersion ?? null, p_client_request_id: i.clientRequestId ?? null });
  }
  comment(id: string, note: string) { return this.rpc<DevBug>('bug_dev_comment', { p_id: id, p_note: note }); }
  team() { return this.rpc<DevTeamMember[]>('dev_team_list'); }
  setTeam(profileId: string, member: boolean, lead?: boolean) { return this.rpc<DevTeamMember[]>('dev_team_set', { p_profile: profileId, p_member: member, p_lead: lead ?? null }); }
  /** 20270504000100: the Bugs table and the report (developers), delete, and the reports sent to HR */
  /** null before the migration is run (the service then falls back to the existing list, so the page keeps working) */
  async board(): Promise<BugBoard | null> {
    const { data, error } = await this.db.rpc('bug_board');
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return null;
    return unwrap({ data, error }) as BugBoard;
  }
  remove(id: string) { return this.rpc<{ id: string; reference: string; deleted: boolean }>('bug_dev_delete', { p_id: id }); }
  reportAccess() { return this.rpc<BugReportAccess>('bug_report_access'); }
  reportSubmit(requestId: string, dataHash: string, file: BugReportStoredFile) {
    return this.rpc<{ report: BugReportPage['items'][number]; repeated: boolean; notified?: number }>('bug_report_submit', { p_request_id: requestId, p_data_hash: dataHash, p_file: file });
  }
  reportList(q: BugReportsListQuery) {
    return this.rpc<BugReportPage>('bug_reports_list', { p_q: q.q ?? null, p_from: q.from ?? null, p_to: q.to ?? null, p_page: q.page, p_page_size: q.pageSize });
  }
  reportGet(id: string, action: 'VIEW' | 'DOWNLOAD') {
    return this.rpc<BugReportPage['items'][number] & { storage: BugReportFileRef }>('bug_report_get', { p_id: id, p_action: action });
  }
}
