import type { CrocodialCallsPage, CrocodialFilterOption, CrocodialLeadDemoRequired } from '../../shared/contracts.js';
import { AppError } from '../http/errors.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { HrSyncStatus, CrocodialAccount, CrocodialRefreshCapabilities, CrocodialRefreshRequest, CrocodialConnectionHealth, CrocodialAdminOverview, CrocodialConnection, CrocodialMapping, CrocodialMappingCandidate, CrocodialMappingCheck, CrocodialMyStatus, CrocodialSyncStatus, CrocodialActivity, CrocodialLeads, CrocodialTeamActivity, CrocodialReconcileOverview, CrocodialLeadLinkList, CrocodialLeadActivity, CrocodialTeamLeads, CrocodialStatusMappingResult, CrocodialDivision, CrocodialDemoReady, CrocodialLeadEventsLink } from '../../shared/contracts.js';
import { unwrap } from './base.js';

/** The Crocodial integration's database functions, called with the signed-in user's own login (the database decides who may do what). */
export class CrocodialRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  overview() { return this.rpc<CrocodialAdminOverview>('croc_admin_overview'); }
  /** (20270328000100) one Admin account: its branches, users, mapping and sync state */
  account(connectionId: string) { return this.rpc<{ accounts: CrocodialAccount[] }>('croc_account_overview', { p_connection: connectionId }); }
  rolloutSet(departmentId: string, division: string, allowed: boolean, note: string | null) {
    return this.rpc<CrocodialAdminOverview>('croc_rollout_set', { p_department: departmentId, p_division: division, p_allowed: allowed, p_note: note });
  }
  connectionSave(p: Record<string, unknown>) { return this.rpc<CrocodialConnection>('croc_connection_save', { p }); }
  connection(id: string) { return this.rpc<CrocodialConnection>('croc_admin_connection', { p_id: id }); }
  /** (20270503000200) the Super Admin removes a switched-off connection that never counted anything (the database checks) */
  connectionRemove(id: string, confirmName: string) { return this.rpc<CrocodialAdminOverview>('croc_connection_remove', { p_connection: id, p_confirm_name: confirmName }); }
  calls(filter: Record<string, unknown>, sort: string, offset: number, limit: number) {
    return this.rpc<CrocodialCallsPage>('croc_calls_search', { p_filter: filter, p_sort: sort, p_offset: offset, p_limit: limit });
  }
  /** (20270402000100) the Admin account / branch / department / division combinations the caller may filter by */
  filterOptions() { return this.rpc<CrocodialFilterOption[]>('croc_filter_options'); }
  /** (20270501000400) unlink one department from a connection; the database checks who may and that nothing still depends on it */
  departmentLinkRemove(linkId: string) { return this.rpc<CrocodialAdminOverview>('croc_department_link_remove', { p_link: linkId }); }
  departmentLinkBranchSet(linkId: string, branch: number | null) {
    return this.rpc<{ id: string; branchExternalId: number | null; mappedOutsideBranch: { mappingId: string; externalName: string | null }[] }>('croc_department_link_branch_set', { p_link: linkId, p_branch: branch });
  }
  departmentLinkSave(connectionId: string, departmentId: string, division: CrocodialDivision, enabled: boolean, stage: string) {
    return this.rpc<{ id: string }>('croc_department_link_save', {
      p_connection: connectionId, p_department: departmentId, p_division: division, p_enabled: enabled, p_stage: stage
    });
  }
  // (20270330000100) Sales keeps calling the functions as they were, so Sales works before that migration is run; only Support passes p_division
  mappingCandidates(connectionId: string, departmentId: string, division: CrocodialDivision = 'SALES') {
    return this.rpc<CrocodialMappingCandidate[]>('croc_mapping_candidates', {
      p_connection: connectionId, p_department: departmentId, ...(division === 'SALES' ? {} : { p_division: division })
    });
  }
  mappingCheck(connectionId: string, externalEmployeeId: number, profileId: string, departmentId: string, division: CrocodialDivision = 'SALES') {
    return this.rpc<CrocodialMappingCheck>('croc_mapping_check', {
      p_connection: connectionId, p_external_employee: externalEmployeeId, p_profile: profileId, p_department: departmentId,
      ...(division === 'SALES' ? {} : { p_division: division })
    });
  }
  mappingCreate(connectionId: string, externalEmployeeId: number, profileId: string, departmentId: string, division: CrocodialDivision = 'SALES') {
    return this.rpc<CrocodialMapping>('croc_mapping_create', {
      p_connection: connectionId, p_external_employee: externalEmployeeId, p_profile: profileId, p_department: departmentId,
      ...(division === 'SALES' ? {} : { p_division: division })
    });
  }
  mappingApprove(id: string) { return this.rpc<CrocodialMapping>('croc_mapping_approve', { p_id: id }); }
  mappingCountFrom(id: string, from: string | null) { return this.rpc<CrocodialMapping>('croc_mapping_count_from', { p_id: id, p_from: from }); }
  mappingRevoke(id: string, reason: string | null) { return this.rpc<CrocodialMapping>('croc_mapping_revoke', { p_id: id, p_reason: reason }); }
  myStatus() { return this.rpc<CrocodialMyStatus>('croc_my_status'); }
  refreshCapabilities() { return this.rpc<CrocodialRefreshCapabilities>('croc_refresh_capabilities'); }
  /** kick: the connections this request started (read by the server right away); never sent to the browser */
  refreshRequest(scope: string, departmentId: string | null) {
    return this.rpc<CrocodialRefreshRequest & { kick: string[] }>('croc_refresh_request', { p_scope: scope, p_department: departmentId });
  }
  refreshStatus(id: string) { return this.rpc<CrocodialRefreshRequest>('croc_refresh_status', { p_id: id }); }
  /** (20270509000100) the per-employee result of HR's "Sync All Employee Data" */
  hrSyncStatus(id: string) { return this.rpc<HrSyncStatus>('croc_hr_sync_status', { p_id: id }); }
  connectionHealth() { return this.rpc<Omit<CrocodialConnectionHealth, 'current'>[]>('croc_connection_health'); }
  activity(profileId: string | null, from: string | null, to: string | null) {
    return this.rpc<CrocodialActivity>('croc_activity', { p_profile: profileId, p_from: from, p_to: to });
  }
  /** (20270426000400) Demo required on a Crocodial lead of the caller: the database links or creates the CRM lead and sends it to Appointo. */
  async leadDemoRequired(externalId: number, note: string | null): Promise<CrocodialLeadDemoRequired> {
    const { data, error } = await this.db.rpc('croc_lead_demo_required', { p_external_id: externalId, p_note: note });
    if (error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Demo required from Crocodial needs the latest database update. Ask the Super Admin.');
    }
    return unwrap({ data, error }) as CrocodialLeadDemoRequired;
  }
  leads(profileId: string | null, search: string | null, filter: string, page: number, pageSize: number) {
    return this.rpc<CrocodialLeads>('croc_leads', { p_profile: profileId, p_search: search, p_filter: filter, p_page: page, p_page_size: pageSize });
  }
  teamActivity(from: string | null, to: string | null, departmentId: string | null, teamId: string | null) {
    return this.rpc<CrocodialTeamActivity>('croc_team_activity', { p_from: from, p_to: to, p_department: departmentId, p_team: teamId });
  }
  syncStatus() { return this.rpc<CrocodialSyncStatus[]>('croc_sync_status'); }
  // the CRM lead pipeline (20270304000100): Super Admin only, checked by each function
  reconcileOverview(connectionId: string) { return this.rpc<CrocodialReconcileOverview>('croc_reconcile_overview', { p_connection: connectionId }); }
  leadLinks(connectionId: string, status: string | null, page: number, pageSize: number) {
    return this.rpc<CrocodialLeadLinkList>('croc_lead_links_list', { p_connection: connectionId, p_status: status, p_page: page, p_page_size: pageSize });
  }
  leadLinkResolve(id: string, action: string, customerId: string | null) { return this.rpc<{ id: string; status: string }>('croc_lead_link_resolve', { p_link: id, p_action: action, p_customer: customerId }); }
  leadImportSet(connectionId: string, departmentId: string, mode: string) { return this.rpc<{ mode: string }>('croc_lead_import_set', { p_connection: connectionId, p_department: departmentId, p_mode: mode }); }
  statusMappingSet(connectionId: string, status: string, disposition: string | null) {
    return this.rpc<CrocodialStatusMappingResult>('croc_status_mapping_set', { p_connection: connectionId, p_status: status, p_disposition: disposition });
  }
  statusMappingTagSet(connectionId: string, status: string, tagId: string | null, ignore: boolean) {
    return this.rpc<CrocodialStatusMappingResult>('croc_status_mapping_tag_set', { p_connection: connectionId, p_status: status, p_tag: tagId, p_ignore: ignore });
  }
  // Demo Ready -> Business Associate (20270413000100): the account's managers only, checked by each function
  demoReady(connectionId: string) { return this.rpc<CrocodialDemoReady>('croc_demo_ready_get', { p_connection: connectionId }); }
  scheduleStatusesSet(connectionId: string, statuses: string[]) { return this.rpc<CrocodialDemoReady>('croc_demo_ready_schedule_set', { p_connection: connectionId, p_statuses: statuses }); }
  demoReadySet(connectionId: string, mode: string, statuses: string[]) { return this.rpc<CrocodialDemoReady>('croc_demo_ready_set', { p_connection: connectionId, p_mode: mode, p_statuses: statuses }); }
  teamLeads(departmentId: string | null, teamId: string | null) { return this.rpc<CrocodialTeamLeads>('croc_team_leads', { p_department: departmentId, p_team: teamId }); }
  leadActivity(customerId: string) { return this.rpc<CrocodialLeadActivity>('croc_lead_activity', { p_customer: customerId }); }
  /** Checks the caller (Super Admin), the connection is on, and the 5-minute limit; records the request. */
  syncRequest(id: string) { return this.rpc<{ id: string; credentialRef: string | null }>('croc_sync_request', { p_connection: id }); }
  // ---- stored Crocodial keys (20270307000100)
  /** As the signed-in user: refused (FORBIDDEN) unless they manage the connection. */
  /** (20270427000200) the account's "Lead edited" link: shown, created (only the key's hash and last 4 reach the database), removed */
  leadEventsStatus(id: string) { return this.rpc<CrocodialLeadEventsLink>('croc_webhook_status', { p_connection: id }); }
  leadEventsSet(id: string, hash: string, last4: string) {
    return this.rpc<CrocodialLeadEventsLink>('croc_webhook_set', { p_connection: id, p_token_hash: hash, p_last4: last4 });
  }
  leadEventsClear(id: string) { return this.rpc<CrocodialLeadEventsLink>('croc_webhook_clear', { p_connection: id }); }
  canManageCheck(id: string) { return this.rpc<void>('croc_can_manage_check', { p_connection: id }); }
  /** Service role only: the ciphertext, fingerprint and last 4 of a key the server encrypted (never the key itself). */
  tokenStore(id: string, ciphertext: string, fingerprint: string, last4: string, actorId: string) {
    return this.rpc<CrocodialConnection>('croc_token_store', { p_connection: id, p_ciphertext: ciphertext, p_fingerprint: fingerprint, p_last4: last4, p_actor: actorId });
  }
  /** Service role only: clears the key and switches the connection off. */
  tokenClear(id: string, actorId: string) { return this.rpc<CrocodialConnection>('croc_token_clear', { p_connection: id, p_actor: actorId }); }
  /** Service role only: the stored ciphertext (the server decrypts it), or null. */
  tokenCiphertext(id: string) { return this.rpc<string | null>('croc_token_ciphertext', { p_connection: id }); }
}
