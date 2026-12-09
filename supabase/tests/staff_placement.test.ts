// Changing a person's role / team / Team Lead (Managing Director / CEO) and "Reports to" when adding a Team Member:
// the shared validation (the same schema in the dialog and the server) and the rule that makes an open dashboard switch by itself.
import { staffPlacementSchema, userCreateSchema } from '../../shared/validation';
import { hasNewPlacementChange, PLACEMENT_CHANGE_TYPES } from '../../src/lib/notifications/notificationSync';
import type { Notification } from '../../shared/contracts';

let passed = 0;
function check(ok: unknown, label: string) {
  if (!ok) { console.error(`not ok - ${label}`); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const T = '11111111-1111-4111-8111-111111111111', L = '22222222-2222-4222-8222-222222222222', D = '33333333-3333-4333-8333-333333333333';

// --- the dialog's request
check(staffPlacementSchema.safeParse({ role: 'TEAM_MEMBER', teamId: T, teamLeadId: L, salesSubRole: 'BUSINESS_ASSOCIATE' }).success, 'a Team Member with a team, a Team Lead and a Sales role');
check(staffPlacementSchema.safeParse({ role: 'TEAM_HEAD', teamId: T, successorLeadId: L, note: 'Promoted' }).success, 'a Team Lead with a successor and a note');
check(staffPlacementSchema.safeParse({ role: 'DEPARTMENT_HEAD', departmentId: D, teamId: null }).success, 'a Department Head with a department and no team');
check(!staffPlacementSchema.safeParse({ role: 'DEPARTMENT_HEAD', departmentId: D, teamId: T }).success, 'a Department Head has no team');
check(!staffPlacementSchema.safeParse({ role: 'TEAM_MEMBER' }).success, 'a Team Member needs a team');
check(!staffPlacementSchema.safeParse({ role: 'TEAM_HEAD', teamId: T, teamLeadId: L }).success, 'only a Team Member reports to a Team Lead');
check(!staffPlacementSchema.safeParse({ role: 'TEAM_HEAD', teamId: T, salesSubRole: 'TELECALLER' }).success, 'only a Team Member has a Sales role');
check(!staffPlacementSchema.safeParse({ role: 'SUPER_ADMIN', teamId: T }).success, 'nobody is made Managing Director');
check(!staffPlacementSchema.safeParse({ role: 'TEAM_MEMBER', teamId: T, extra: 1 }).success, 'unknown fields are refused');
check(!staffPlacementSchema.safeParse({ role: 'TEAM_MEMBER', teamId: 'not-a-uuid' }).success, 'ids are checked');

// --- "Reports to" when adding a Team Member
const base = { email: 'new@amuwa.com', fullName: 'New Person', teamId: T };
check(userCreateSchema.safeParse({ ...base, role: 'TEAM_MEMBER', teamLeadId: L }).success, 'a new Team Member can be added under a Team Lead');
check(userCreateSchema.safeParse({ ...base, role: 'TEAM_MEMBER' }).success, 'the Team Lead stays optional');
check(!userCreateSchema.safeParse({ ...base, role: 'TEAM_HEAD', teamLeadId: L }).success, 'a new Team Lead does not report to a Team Lead');

// --- the open dashboard switches when the person's own role or team changes
const n = (id: string, type: string): Notification => ({ id, type, title: 't', body: '', readAt: null, createdAt: new Date().toISOString() } as unknown as Notification);
const seen = new Set(['old']);
check(PLACEMENT_CHANGE_TYPES.has('ROLE_CHANGED') && PLACEMENT_CHANGE_TYPES.has('TEAM_ASSIGNED'), 'a role change and a team assignment switch the dashboard');
check(hasNewPlacementChange([n('new', 'ROLE_CHANGED')], seen), 'a new role change reloads the profile');
check(hasNewPlacementChange([n('new', 'TEAM_ASSIGNED'), n('old', 'TASK_ASSIGNED')], seen), 'so does a new team assignment');
check(!hasNewPlacementChange([n('old', 'ROLE_CHANGED')], new Set(['old'])), 'a change already seen (or loaded at sign-in) does not reload again');
check(!hasNewPlacementChange([n('new', 'TASK_ASSIGNED'), n('x', 'TEAM_MEMBER_ASSIGNED')], seen), 'other notifications (a member joining MY team) do not');

console.log(`=== STAFF PLACEMENT CHECKS PASSED (${passed}) ===`);
