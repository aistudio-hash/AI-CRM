// The input rules of the employee transfer (docs/EMPLOYEE_TRANSFER.md) as the screen and the API check them before the database checks them again:
// who goes where, the mandatory reason and confirmation, the date, the list filters and the page limits. The role of the person making the
// request is never part of the input.
import {
  employeeReassignWorkSchema, employeeTransferCancelSchema, employeeTransferCreateSchema, employeeTransferEmployeesQuerySchema, employeeTransferHistoryQuerySchema, employeeTransferPlanSchema
} from '../../shared/validation.js';
import { EmployeeTransferService } from '../../server/services/EmployeeTransferService.js';

let passed = 0;
const check = (cond: boolean, name: string, extra?: unknown) => {
  if (!cond) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++;
  console.log('ok -', name);
};
const ID = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const plan = (o: Record<string, unknown> = {}) => employeeTransferPlanSchema.safeParse({ profileId: ID, role: 'TEAM_MEMBER', departmentId: ID2, teamId: ID2, ...o });
const create = (o: Record<string, unknown> = {}) => employeeTransferCreateSchema.safeParse({ profileId: ID, role: 'TEAM_MEMBER', teamId: ID2, reason: 'Moved to Support', confirm: true, ...o });
const msg = (r: { success: boolean; error?: { issues: { message: string }[] } }) => (r.success ? '' : r.error!.issues.map(i => i.message).join(' | '));

check(plan().success && plan({ ceoId: ID2, teamLeadId: ID2, salesSubRole: 'TELECALLER', effectiveDate: '2027-01-15' }).success, 'a complete placement is valid');
check(plan({ ceoId: null, departmentId: null, teamId: null, teamLeadId: null, successorLeadId: null, salesSubRole: null, headDivision: null, effectiveDate: null }).success, 'every optional part may be empty');
check(!plan({ profileId: undefined }).success && !plan({ profileId: 'not-a-uuid' }).success, 'the employee is required (a UUID)');
check(!plan({ role: undefined }).success && !plan({ role: 'SUPER_ADMIN' }).success && !plan({ role: 'ADMIN' }).success, 'the destination role is one of the three existing roles: no Managing Director, no new role');
check(plan({ role: 'DEPARTMENT_HEAD', teamId: null, headDivision: 'SUPPORT' }).success && !plan({ headDivision: 'BOTH' }).success, 'a Department Head side is Sales or Support');
check(!plan({ teamId: 'x' }).success && !plan({ ceoId: 'x' }).success && !plan({ successorLeadId: 'x' }).success, 'ids are UUIDs');
check(!plan({ effectiveDate: '15-01-2027' }).success && !plan({ effectiveDate: '2027-13-45' }).success && /valid effective date/.test(msg(plan({ effectiveDate: 'soon' }))), 'the date is a real YYYY-MM-DD');
check(!plan({ salesSubRole: 'KING' }).success, 'a Sales role must be an existing one');
check(!plan({ role: 'TEAM_MEMBER', role2: 'x' }).success && !plan({ isAdmin: true }).success, 'unknown fields are refused (nothing about the caller is accepted)');

check(create().success, 'a transfer with a reason and a confirmation is valid');
check(/reason/i.test(msg(create({ reason: '' }))) && /reason/i.test(msg(create({ reason: '  ' }))) && /reason/i.test(msg(create({ reason: 'ab' }))) && !create({ reason: undefined }).success, 'the reason is mandatory (at least three characters)');
check(/too long/.test(msg(create({ reason: 'x'.repeat(501) }))) && create({ reason: 'x'.repeat(500) }).success, 'the reason has a limit of 500 characters');
check(/Confirm the transfer/.test(msg(create({ confirm: false }))) && !create({ confirm: undefined }).success && !create({ confirm: 'true' }).success, 'the explicit confirmation is required');
check(create({ remarks: 'Needs a handover note' }).success && create({ remarks: null }).success && !create({ remarks: 'x'.repeat(1001) }).success, 'remarks are optional and bounded');
check(employeeTransferCancelSchema.safeParse({}).success && employeeTransferCancelSchema.safeParse({ note: 'Changed mind' }).success && !employeeTransferCancelSchema.safeParse({ note: 'x'.repeat(501) }).success && !employeeTransferCancelSchema.safeParse({ status: 'COMPLETED' }).success, 'a cancel takes an optional note and nothing else');

const l = employeeTransferEmployeesQuerySchema.parse({});
check(l.page === 1 && l.pageSize === 20, 'the list defaults to page 1 of 20');
const l2 = employeeTransferEmployeesQuerySchema.safeParse({ page: '3', pageSize: '50', role: 'TEAM_HEAD', status: 'ACTIVE', ceoId: ID, departmentId: ID, teamId: ID, search: ' Asha ' });
check(l2.success && l2.data.page === 3 && l2.data.pageSize === 50 && l2.data.search === 'Asha', 'query strings are numbers and the search is trimmed');
check(!employeeTransferEmployeesQuerySchema.safeParse({ pageSize: '500' }).success && !employeeTransferEmployeesQuerySchema.safeParse({ page: '0' }).success && !employeeTransferEmployeesQuerySchema.safeParse({ role: 'SUPER_ADMIN' }).success, 'page size and page are bounded; the role filter is a real role');
const h = employeeTransferHistoryQuerySchema.safeParse({ status: 'REJECTED', profileId: ID, page: '2' });
check(h.success && h.data.status === 'REJECTED' && h.data.pageSize === 20 && !employeeTransferHistoryQuerySchema.safeParse({ status: 'DONE' }).success, 'the history filters by the four statuses');

// the service refuses anybody but the Super Admin before it touches the repository (the database refuses again)
let calls = 0;
const repo = new Proxy({}, { get: () => () => { calls++; return Promise.resolve({}); } }) as never;
const svc = new EmployeeTransferService(repo);
const asRole = (role: string) => ({ id: ID, role }) as never;
const refused = async (fn: () => unknown) => { try { await fn(); return false; } catch (e) { return (e as { code?: string }).code === 'FORBIDDEN'; } };
const body = { profileId: ID, role: 'TEAM_MEMBER', teamId: ID2, reason: 'Moved', confirm: true };
for (const role of ['DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER', 'CLIENT']) {
  const a = asRole(role);
  const all = await Promise.all([
    refused(() => svc.employees(a, {})), refused(() => svc.destinations(a)), refused(() => svc.history(a, {})), refused(() => svc.impact(a, ID)),
    refused(() => svc.preview(a, body)), refused(() => svc.create(a, body)), refused(() => svc.cancel(a, ID, {}))]);
  check(all.every(Boolean), `${role}: every transfer endpoint is refused`);
}
check(calls === 0, 'and the database was never called for them');
await svc.create(asRole('SUPER_ADMIN'), body);
check(calls === 1, 'the Super Admin reaches the database');
check(await (async () => { try { await svc.create(asRole('SUPER_ADMIN'), { ...body, confirm: false }); return false; } catch { return calls === 1; } })(), 'an unconfirmed transfer never reaches the database');

// ---- part 3: Reassign work ----
const rw = { toMemberId: ID, toTicketAssigneeId: ID2, reason: 'Moving to another department', confirm: true };
check(employeeReassignWorkSchema.safeParse(rw).success, 'reassign work: a colleague per kind, a reason and the confirmation');
check(employeeReassignWorkSchema.safeParse({ reason: 'Nobody chosen: queue it', confirm: true }).success, 'reassign work: no colleague at all is valid (everything goes to the queue)');
check(employeeReassignWorkSchema.safeParse({ ...rw, toOwnerId: null, toLeadId: null }).success, 'reassign work: a kind can be left empty with null');
check(!employeeReassignWorkSchema.safeParse({ ...rw, confirm: false }).success && !employeeReassignWorkSchema.safeParse({ reason: 'Moving to another department' }).success, 'reassign work: the confirmation is required');
check(!employeeReassignWorkSchema.safeParse({ ...rw, reason: '' }).success && !employeeReassignWorkSchema.safeParse({ ...rw, reason: 'ab' }).success && !employeeReassignWorkSchema.safeParse({ ...rw, reason: 'x'.repeat(501) }).success, 'reassign work: the reason is 3 to 500 characters');
check(!employeeReassignWorkSchema.safeParse({ ...rw, toMemberId: 'nobody' }).success, 'reassign work: a colleague is an id');
check(!employeeReassignWorkSchema.safeParse({ ...rw, isAdmin: true }).success && !employeeReassignWorkSchema.safeParse({ ...rw, status: 'COMPLETED' }).success, 'reassign work: no other field is accepted');
const before = calls;
for (const role of ['DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER', 'CLIENT']) {
  const a = asRole(role);
  const all = await Promise.all([refused(() => svc.reassignImpact(a, ID)), refused(() => svc.reassignWork(a, ID, rw))]);
  check(all.every(Boolean), `${role}: both reassign-work endpoints are refused`);
}
check(calls === before, 'reassign work: the database was never called for them');
await svc.reassignWork(asRole('SUPER_ADMIN'), ID, rw);
check(calls === before + 1, 'reassign work: the Super Admin reaches the database');
check(await (async () => { try { await svc.reassignWork(asRole('SUPER_ADMIN'), ID, { ...rw, confirm: false }); return false; } catch { return calls === before + 1; } })(), 'reassign work: an unconfirmed reassignment never reaches the database');
check(await (async () => { try { await svc.reassignImpact(asRole('SUPER_ADMIN'), 'not-an-id'); return false; } catch { return calls === before + 1; } })(), 'reassign work: a malformed id never reaches the database');
console.log(`=== EMPLOYEE TRANSFER VALIDATION TESTS PASSED (${passed}) ===`);
