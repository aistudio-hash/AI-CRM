/**
 * Sales designation and management level (docs/SALES_DESIGNATION_MANAGEMENT_LEVEL.md), no database:
 * the eligibility rule and the labels (shared/contracts.ts), the request schemas (shared/validation.ts) and the server's UserService with a fake
 * repository (the order of the checks, the roll-back, who may). The database's own enforcement is supabase/tests/sales_designation_test.sql.
 */
import {
  SALES_DESIGNATIONS, SALES_DESIGNATION_LABELS, SALES_MANAGEMENT_LEVELS, salesDesignationProblem, salesDesignationTitle, salesLevelsForDesignation, type Profile
} from '../../shared/contracts.js';
import { reportingManagerOptionsQuerySchema, salesProfileSchema, userCreateSchema } from '../../shared/validation.js';
import { UserService } from '../../server/services/UserService.js';
import { AppError } from '../../server/http/errors.js';
import type { Actor } from '../../server/auth/authenticate.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log('ok -', name);
};

// ---- the rule ----
check(JSON.stringify(salesLevelsForDesignation('TELECALLER')) === '["TEAM_MEMBER"]', 'a Telecaller is offered the Team Member level only');
for (const d of ['BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER'] as const) {
  check(JSON.stringify(salesLevelsForDesignation(d)) === JSON.stringify(SALES_MANAGEMENT_LEVELS), `${SALES_DESIGNATION_LABELS[d]} is offered Team Member, Team Lead and Department Head`);
}
check(salesLevelsForDesignation(null).length === 0, 'no designation, no level offered');
check(salesDesignationProblem('TEAM_MEMBER', 'TELECALLER') === null, 'Telecaller as Team Member is fine');
check(salesDesignationProblem('TEAM_HEAD', 'TELECALLER') === 'A Telecaller can only be a Team Member.', 'Telecaller as Team Lead is refused');
check(salesDesignationProblem('DEPARTMENT_HEAD', 'TELECALLER') === 'A Telecaller can only be a Team Member.', 'Telecaller as Department Head is refused');
for (const level of SALES_MANAGEMENT_LEVELS) for (const d of SALES_DESIGNATIONS) {
  const expected = d === 'TELECALLER' && level !== 'TEAM_MEMBER' ? 'problem' : 'ok';
  check((salesDesignationProblem(level, d) ? 'problem' : 'ok') === expected, `${d} as ${level}: ${expected}`);
}
check(salesDesignationProblem('TEAM_MEMBER', 'ASTRONAUT') !== null, 'an unknown designation is refused');
check(salesDesignationProblem('SUPER_ADMIN', 'BUSINESS_ASSOCIATE') !== null, 'the Managing Director has no Sales designation');
check(salesDesignationProblem('TEAM_HEAD', null) === null, 'no designation is never a problem (every other department)');
check(salesDesignationTitle('BUSINESS_ASSOCIATE', 'TEAM_HEAD') === 'Business Associate – Team Lead', 'title: Business Associate – Team Lead');
check(salesDesignationTitle('SALES_EXECUTIVE', 'DEPARTMENT_HEAD') === 'Sales Executive – Department Head', 'title: Sales Executive – Department Head');
check(salesDesignationTitle('TELECALLER', 'TEAM_MEMBER') === 'Telecaller – Team Member', 'title: Telecaller – Team Member');
check(salesDesignationTitle(null, 'TEAM_HEAD') === 'Team Lead', 'title without a designation is the level');

// ---- the schemas ----
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const create = (o: Record<string, unknown>) => userCreateSchema.safeParse({ email: 'a@example.com', fullName: 'A B', role: 'TEAM_MEMBER', teamId: uuid(1), ...o });
check(create({ salesDesignation: 'TELECALLER' }).success, 'create: Telecaller Team Member is accepted');
check(!create({ salesDesignation: 'TELECALLER', role: 'TEAM_HEAD' }).success, 'create: Telecaller Team Lead is refused');
check(!create({ salesDesignation: 'TELECALLER', role: 'DEPARTMENT_HEAD', teamId: undefined, departmentId: uuid(2), headDivision: 'SALES' }).success, 'create: Telecaller Department Head is refused');
check(create({ salesDesignation: 'BUSINESS_ASSOCIATE', role: 'TEAM_HEAD' }).success, 'create: Business Associate Team Lead is accepted');
check(create({ salesDesignation: 'BUSINESS_PARTNER', role: 'DEPARTMENT_HEAD', teamId: undefined, departmentId: uuid(2), headDivision: 'SALES' }).success, 'create: Business Partner Department Head (Sales side) is accepted');
check(!create({ salesDesignation: 'SALES_EXECUTIVE', role: 'DEPARTMENT_HEAD', teamId: undefined, departmentId: uuid(2), headDivision: 'SUPPORT' }).success, 'create: a Sales designation on the Support side is refused');
check(!create({ salesDesignation: 'ASTRONAUT' }).success, 'create: an unknown designation is refused');
check(!create({ salesDesignation: 'SALES_EXECUTIVE', salesSubRole: 'TELECALLER' }).success, 'create: a designation and a Sales role together are refused');
check(!create({ salesDesignation: 'SALES_EXECUTIVE', technicalConsultant: true }).success, 'create: a designation and Technical Consultant together are refused');
check(create({ salesDesignation: 'SALES_EXECUTIVE', managerId: uuid(3) }).success, 'create: a Team Member may name a reporting manager');
check(!create({ salesDesignation: 'SALES_EXECUTIVE', role: 'TEAM_HEAD', managerId: uuid(3) }).success, 'create: a Team Lead does not choose a reporting manager');
check(create({}).success, 'create: nothing new is required (existing callers keep working)');
check(create({ salesSubRole: 'TELECALLER' }).success, 'create: the existing Sales role still works');
check(salesProfileSchema.safeParse({ designation: 'TELECALLER' }).success, 'change: a designation alone is accepted');
check(salesProfileSchema.safeParse({ designation: 'BUSINESS_ASSOCIATE', role: 'TEAM_HEAD', teamId: uuid(1) }).success, 'change: Business Associate to Team Lead is accepted');
check(!salesProfileSchema.safeParse({ designation: 'TELECALLER', role: 'TEAM_HEAD', teamId: uuid(1) }).success, 'change: Telecaller to Team Lead is refused');
check(!salesProfileSchema.safeParse({ designation: 'TELECALLER', role: 'DEPARTMENT_HEAD' }).success, 'change: Telecaller to Department Head is refused');
check(!salesProfileSchema.safeParse({ designation: 'BUSINESS_ASSOCIATE', role: 'SUPER_ADMIN' }).success, 'change: the Managing Director level cannot be chosen');
check(!salesProfileSchema.safeParse({ designation: 'BUSINESS_ASSOCIATE', role: 'OPERATIONS_HEAD' }).success, 'change: the CEO is not a level offered here');
check(!salesProfileSchema.safeParse({ designation: 'BUSINESS_ASSOCIATE', id: uuid(9) }).success, 'change: no extra fields (the person comes from the URL)');
check(reportingManagerOptionsQuerySchema.safeParse({ role: 'TEAM_MEMBER', teamId: uuid(1) }).success, 'options: a level and a team');
check(!reportingManagerOptionsQuerySchema.safeParse({ role: 'SUPER_ADMIN' }).success, 'options: the Managing Director has no options');

// ---- the service with a fake repository ----
const calls: string[] = [];
const profileRow = (o: Partial<Profile>): Profile => ({
  id: uuid(50), email: 'x@example.com', fullName: 'X', avatarUrl: null, phone: null, position: null, role: 'TEAM_MEMBER', isTechnicalConsultant: false,
  status: 'ACTIVE', departmentId: uuid(2), teamId: uuid(1), createdAt: '', ...o
} as Profile);
let failDesignation = false;
let storedManager: string | null = null;
const fakeProfiles = {
  assertCanCreate: async () => { calls.push('assertCanCreate'); },
  assertDesignationAllowed: async () => { calls.push('assertDesignationAllowed'); },
  teamDivision: async () => 'SALES',
  assertSalesStaffAllowed: async (a: { role: string; designation: string | null }) => {
    calls.push(`assertSalesStaffAllowed:${a.role}:${a.designation}`);
    if (a.designation === 'TELECALLER' && a.role !== 'TEAM_MEMBER') throw new AppError('VALIDATION_ERROR', 'A Telecaller can only be a Team Member.');
  },
  setSalesDesignation: async (id: string, d: string) => { calls.push(`setSalesDesignation:${d}`); if (failDesignation) throw new AppError('FORBIDDEN', 'no'); return { id, role: 'TEAM_MEMBER', salesDesignation: d }; },
  setSalesProfile: async (id: string, a: { designation: string; role: string }) => { calls.push(`setSalesProfile:${a.designation}:${a.role}`); return { id }; },
  assignMemberToLead: async (_id: string, lead: string) => { calls.push('assignMemberToLead'); storedManager = lead; },
  findById: async (id: string) => profileRow({ id, managerId: storedManager, salesDesignation: 'SALES_EXECUTIVE' }),
  reportingLine: async () => ({ kind: 'TEAM_LEAD', manager: null }),
  reportingManagerOptions: async () => ({ kind: 'TEAM_LEAD', required: false, options: [] })
};
const fakeAuth = {
  createProvisionedUser: async () => { calls.push('createUser'); return uuid(50); },
  deleteUser: async () => { calls.push('deleteUser'); },
  savePersonalDetails: async () => { calls.push('saveDetails'); },
  releaseWelcomeEmail: async () => { calls.push('welcome'); }
};
const service = new UserService(fakeProfiles as never, fakeAuth as never);
const actor = (role: Actor['role']): Actor => ({ id: uuid(90), email: 'me@example.com', role, status: 'ACTIVE', departmentId: uuid(2), teamId: uuid(1) });
const details = { designation: 'Team Member', joiningDate: '2025-01-10', dateOfBirth: '1990-05-05', bloodGroup: 'A+', contactNumber: '+91 98111 22222', emergencyContact: '+91 98765 43210' };
const body = (o: Record<string, unknown>) => ({ email: 'n@example.com', fullName: 'N N', role: 'TEAM_MEMBER', teamId: uuid(1), details, ...o });
const outcome = async (fn: () => Promise<unknown>) => { calls.length = 0; try { await fn(); return 'ok'; } catch (e) { return e instanceof AppError ? e.code : 'ERR'; } };

check(await outcome(() => service.create(actor('DEPARTMENT_HEAD'), body({ salesDesignation: 'BUSINESS_ASSOCIATE', role: 'TEAM_HEAD' }))) === 'ok', 'service: a Department Head adds a Business Associate Team Lead');
check(calls.indexOf('assertSalesStaffAllowed:TEAM_HEAD:BUSINESS_ASSOCIATE') >= 0 && calls.indexOf('assertSalesStaffAllowed:TEAM_HEAD:BUSINESS_ASSOCIATE') < calls.indexOf('createUser'), 'service: the combination is checked BEFORE the account exists');
check(calls.includes('setSalesDesignation:BUSINESS_ASSOCIATE') && calls.indexOf('setSalesDesignation:BUSINESS_ASSOCIATE') > calls.indexOf('createUser'), 'service: the designation is saved after the account');
check(await outcome(() => service.create(actor('DEPARTMENT_HEAD'), body({ salesDesignation: 'TELECALLER', role: 'TEAM_HEAD' }))) === 'VALIDATION_ERROR' && !calls.includes('createUser'), 'service: a Telecaller Team Lead is refused and no account is made');
check(await outcome(() => service.create(actor('TEAM_MEMBER'), body({ salesDesignation: 'SALES_EXECUTIVE' }))) === 'FORBIDDEN' && !calls.includes('createUser'), 'service: a Team Member cannot create anyone');
check(await outcome(() => service.create(actor('DEPARTMENT_HEAD'), body({ managerId: uuid(7) }))) === 'ok' && calls.includes('assertSalesStaffAllowed:TEAM_MEMBER:null') && calls.includes('assignMemberToLead'), 'service: a reporting manager without a designation is checked first and assigned');
storedManager = null;
check(await outcome(() => service.create(actor('DEPARTMENT_HEAD'), body({ salesDesignation: 'SALES_EXECUTIVE', managerId: uuid(7) }))) === 'ok' && calls.includes('assignMemberToLead'), 'service: the Team Lead of a new Team Member is assigned (Department Head / Super Admin)');
failDesignation = true;
check(await outcome(() => service.create(actor('DEPARTMENT_HEAD'), body({ salesDesignation: 'SALES_EXECUTIVE' }))) === 'FORBIDDEN' && calls.includes('deleteUser'), 'service: if the designation cannot be saved the new account is removed again');
failDesignation = false;
check(await outcome(() => service.create(actor('DEPARTMENT_HEAD'), body({}))) === 'ok' && !calls.some(c => c.startsWith('setSalesDesignation')), 'service: an employee of another department is created exactly as before');

check(await outcome(() => service.setSalesProfile(actor('SUPER_ADMIN'), uuid(50), { designation: 'BUSINESS_ASSOCIATE' })) === 'ok' && calls.includes('setSalesDesignation:BUSINESS_ASSOCIATE'), 'service: a designation alone goes through set_sales_designation');
check(await outcome(() => service.setSalesProfile(actor('SUPER_ADMIN'), uuid(50), { designation: 'BUSINESS_ASSOCIATE', role: 'TEAM_HEAD', teamId: uuid(1) })) === 'ok' && calls.includes('setSalesProfile:BUSINESS_ASSOCIATE:TEAM_HEAD'), 'service: a level change goes through sales_profile_set');
check(await outcome(() => service.setSalesProfile(actor('TEAM_HEAD'), uuid(50), { designation: 'BUSINESS_ASSOCIATE', role: 'TEAM_HEAD', teamId: uuid(1) })) === 'FORBIDDEN', 'service: a Team Lead cannot promote anybody');
check(await outcome(() => service.setSalesProfile(actor('DEPARTMENT_HEAD'), uuid(50), { designation: 'BUSINESS_ASSOCIATE', role: 'DEPARTMENT_HEAD' })) === 'FORBIDDEN', 'service: a Department Head cannot make a Department Head');
check(await outcome(() => service.setSalesProfile(actor('TEAM_MEMBER'), uuid(50), { designation: 'BUSINESS_ASSOCIATE' })) === 'FORBIDDEN', 'service: a Team Member cannot change a designation');
check(await outcome(() => service.setSalesProfile(actor('SUPER_ADMIN'), uuid(50), { designation: 'TELECALLER', role: 'TEAM_HEAD', teamId: uuid(1) })) === 'VALIDATION_ERROR', 'service: Telecaller to Team Lead is refused by the shared schema');
check(await outcome(() => service.reportingManagerOptions(actor('TEAM_MEMBER'), { role: 'TEAM_MEMBER', teamId: uuid(1) })) === 'FORBIDDEN', 'service: a Team Member cannot ask who can be placed');
check(await outcome(() => service.reportingManagerOptions(actor('DEPARTMENT_HEAD'), { role: 'TEAM_MEMBER', teamId: uuid(1) })) === 'ok', 'service: a Department Head can');

console.log(`\nALL ${passed} SALES DESIGNATION CHECKS PASSED`);
