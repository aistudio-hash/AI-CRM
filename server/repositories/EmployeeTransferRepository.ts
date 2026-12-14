import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  EmployeeReassignWorkImpact,
  EmployeeReassignWorkResult,
  EmployeeTransferDestinations,
  EmployeeTransferHistoryList,
  EmployeeTransferImpact,
  EmployeeTransferList,
  EmployeeTransferPlan,
  EmployeeTransferResult
} from '../../shared/contracts.js';
import type { EmployeeReassignWorkInput, EmployeeTransferCreateInput, EmployeeTransferEmployeesQuery, EmployeeTransferHistoryQuery, EmployeeTransferPlanInput } from '../../shared/validation.js';
import { unwrap } from './base.js';

/** The employee-transfer functions of the database (20270503000100), called with the signed-in user's own login: only the Super Admin passes their check. */
export class EmployeeTransferRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  private placement(b: EmployeeTransferPlanInput) {
    return {
      p_profile: b.profileId,
      p_role: b.role,
      p_department: b.departmentId ?? null,
      p_team: b.teamId ?? null,
      p_lead: b.teamLeadId ?? null,
      p_ceo: b.ceoId ?? null,
      p_successor: b.successorLeadId ?? null,
      p_sales_sub_role: b.salesSubRole ?? null,
      p_head_division: b.headDivision ?? null,
      p_effective: b.effectiveDate ?? null
    };
  }

  employees(q: EmployeeTransferEmployeesQuery) {
    return this.rpc<EmployeeTransferList>('employee_transfer_employees', {
      p_search: q.search || null,
      p_ceo: q.ceoId ?? null,
      p_department: q.departmentId ?? null,
      p_role: q.role ?? null,
      p_team: q.teamId ?? null,
      p_status: q.status ?? null,
      p_page: q.page,
      p_page_size: q.pageSize
    });
  }
  destinations() { return this.rpc<EmployeeTransferDestinations>('employee_transfer_destinations'); }
  impact(profileId: string) { return this.rpc<EmployeeTransferImpact>('employee_transfer_impact', { p_profile: profileId }); }
  history(q: EmployeeTransferHistoryQuery) {
    return this.rpc<EmployeeTransferHistoryList>('employee_transfer_history', {
      p_profile: q.profileId ?? null,
      p_search: q.search || null,
      p_ceo: q.ceoId ?? null,
      p_department: q.departmentId ?? null,
      p_status: q.status ?? null,
      p_page: q.page,
      p_page_size: q.pageSize
    });
  }
  preview(b: EmployeeTransferPlanInput) { return this.rpc<EmployeeTransferPlan>('employee_transfer_preview', this.placement(b)); }
  create(b: EmployeeTransferCreateInput) {
    return this.rpc<EmployeeTransferResult>('employee_transfer_create', {
      ...this.placement(b),
      p_reason: b.reason,
      p_remarks: b.remarks ?? null,
      p_confirm: b.confirm
    });
  }
  cancel(id: string, note: string | null) { return this.rpc<EmployeeTransferResult>('employee_transfer_cancel', { p_transfer: id, p_note: note }); }
  // part 3: Reassign work (20270504000200)
  reassignImpact(profileId: string) { return this.rpc<EmployeeReassignWorkImpact>('employee_reassign_work_impact', { p_profile: profileId }); }
  reassignWork(profileId: string, b: EmployeeReassignWorkInput) {
    return this.rpc<EmployeeReassignWorkResult>('employee_reassign_work', {
      p_profile: profileId,
      p_to_member: b.toMemberId ?? null,
      p_to_lead: b.toLeadId ?? null,
      p_to_verifier: b.toVerifierId ?? null,
      p_to_owner: b.toOwnerId ?? null,
      p_to_tickets: b.toTicketAssigneeId ?? null,
      p_reason: b.reason,
      p_confirm: b.confirm
    });
  }
}
