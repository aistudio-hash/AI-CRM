// The Sales job role of a Team Lead or Department Head (profiles.job_role, 20270602000100 and 20270609000100): the staff lists read it, also from a
// database that does not have the column yet, and only the Managing Director or a CEO may set it. The database's rules are in job_role_choice_test.sql.
import type { Actor } from '../../server/auth/authenticate';
import { ProfileRepository } from '../../server/repositories/ProfileRepository';
import { UserService } from '../../server/services/UserService';
import type { Profile, Role, TeamDivision } from '../../shared/contracts';
import { staffJobRoleSchema } from '../../shared/validation';
import { departmentHasSales } from '../../src/lib/auth/departmentRoles';
import { JOB_ROLE_LABELS, currentJobRole, headSide, jobRoleChoices, jobRoleFor, offeredJobRoles, staffJobRoleText } from '../../src/lib/auth/jobRoles';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`not ok - ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

interface Answer { data: unknown; error: { code: string; message: string } | null; count?: number }
/** A database client that writes down every read and function call, and answers from the given lists. */
function fakeClient(reads: Answer[], functions: Record<string, Answer> = {}) {
  const asked: { columns: string; rest: string[] }[] = [];
  const called: { name: string; args: unknown }[] = [];
  const query = (): unknown => {
    const read = { columns: '', rest: [] as string[] };
    asked.push(read);
    const chain: unknown = new Proxy({}, {
      get: (_, key) => {
        if (key === 'then') return (resolve: (a: Answer) => void) => resolve(reads.shift() ?? { data: null, error: { code: 'TEST', message: 'one read too many' } });
        if (key === 'select') return (columns: string) => { read.columns = columns; return chain; };
        return (...args: unknown[]) => { read.rest.push(`${String(key)} ${JSON.stringify(args)}`); return chain; };
      }
    });
    return chain;
  };
  const client = { from: query, rpc: async (name: string, args: unknown) => { called.push({ name, args }); return functions[name] ?? { data: null, error: null }; } };
  return { repository: new ProfileRepository(client as never), asked, called };
}
const person = (id: string, role: string, more: Record<string, unknown> = {}) => ({ id, role, email: `${id}@example.com`, full_name: id, status: 'ACTIVE', ...more });
const wantsJobRole = (columns: string) => /\bjob_role\b/.test(columns);
const noColumn: Answer = { data: null, error: { code: '42703', message: 'column profiles.job_role does not exist' } };
const query = { page: 2, pageSize: 25, status: 'ACTIVE', search: 'jo' } as never;
const thrown = async (run: () => Promise<unknown>) => { try { await run(); return null; } catch (e) { return e as { code?: string; message: string }; } };

// --- the staff list
{
  const { repository, asked } = fakeClient([{ data: [person('lead', 'TEAM_HEAD', { job_role: 'BUSINESS_ASSOCIATE' }), person('head', 'DEPARTMENT_HEAD', { job_role: null }),
    person('member', 'TEAM_MEMBER', { job_role: 'TELECALLER', sales_sub_role: 'BUSINESS_ASSOCIATE' })], error: null, count: 3 }]);
  const list = await repository.list(query);
  check(asked.length === 1 && wantsJobRole(asked[0].columns), 'the staff list asks for the job role', asked);
  check(list.items[0].jobRole === 'BUSINESS_ASSOCIATE' && list.items[1].jobRole === null, 'a Team Lead has theirs, a Department Head without one has none', list.items);
  check(list.items[2].jobRole === null && list.items[2].salesSubRole === 'BUSINESS_ASSOCIATE', 'a Team Member\'s job role is their Sales role: an old one left in the column is not shown', list.items[2]);
}
{
  const { repository, asked } = fakeClient([noColumn, { data: [person('lead', 'TEAM_HEAD')], error: null, count: 40 }]);
  const list = await repository.list(query, true);
  check(asked.length === 2 && !wantsJobRole(asked[1].columns) && asked[0].rest.length > 3 && JSON.stringify(asked[0].rest) === JSON.stringify(asked[1].rest),
    'a database without the column: the same list, page and filters are read without it', asked);
  check(list.total === 40 && list.items.length === 1 && !('jobRole' in list.items[0]), 'and the people come without a job role, so the screen knows it cannot be set', list);
}
{
  const { repository, asked } = fakeClient([{ data: null, error: { code: '42501', message: 'permission denied' } }, { data: [], error: null, count: 0 }]);
  const error = await thrown(() => repository.list(query));
  check(asked.length === 1 && error?.code === 'FORBIDDEN', 'any other error is reported, not read again', { asked, error });
}

// --- the Department Heads of a department
const heads = { department_heads_overview: { data: [{ profileId: 'head', access: [] }], error: null } };
{
  const { repository, asked } = fakeClient([{ data: [person('head', 'DEPARTMENT_HEAD', { job_role: 'SALES_EXECUTIVE' })], error: null }], heads);
  const [head] = await repository.departmentHeads('d');
  check(asked.length === 1 && wantsJobRole(asked[0].columns) && head.profile.jobRole === 'SALES_EXECUTIVE', 'the Department Heads of a department come with their job role', { asked, head });
}
{
  const { repository, asked } = fakeClient([noColumn, { data: [person('head', 'DEPARTMENT_HEAD')], error: null }], heads);
  const [head] = await repository.departmentHeads('d');
  check(asked.length === 2 && !!head && !('jobRole' in head.profile), 'and without it from a database that does not have it', { asked, head });
}

// --- signing in reads one profile: it must not depend on the column
{
  const { repository, asked } = fakeClient([{ data: person('lead', 'TEAM_HEAD'), error: null }]);
  const one = await repository.findById('lead');
  check(asked.length === 1 && !wantsJobRole(asked[0].columns) && !('jobRole' in one), 'one profile (sign-in) is read without the job role', asked);
}

// --- setting it
{
  const answer = { id: 'lead', jobRole: 'TELECALLER', changed: true };
  const { repository, called } = fakeClient([], { staff_set_job_role: { data: answer, error: null } });
  const saved = await repository.setJobRole('lead', 'TELECALLER', 'After the review');
  check(JSON.stringify(saved) === JSON.stringify(answer) && JSON.stringify(called) === JSON.stringify([{ name: 'staff_set_job_role', args: { p_profile: 'lead', p_job_role: 'TELECALLER', p_note: 'After the review' } }]),
    'the job role is set with the database function, with the note', called);
}
{
  const { repository } = fakeClient([], { staff_set_job_role: { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } });
  const error = await thrown(() => repository.setJobRole('lead', null));
  check(error?.code === 'SERVICE_UNAVAILABLE' && /database update/.test(error.message), 'before the migration is run the answer says a database update is missing', error);
}
for (const role of ['BUSINESS_ASSOCIATE', 'TELECALLER', 'SALES_EXECUTIVE', null]) check(staffJobRoleSchema.safeParse({ role }).success, `${role ?? 'no job role'} can be chosen`);
check(!staffJobRoleSchema.safeParse({ role: 'INFLUENCER' }).success, 'Influencer cannot: it is a Sales role of Team Members only');
check(!staffJobRoleSchema.safeParse({}).success, 'the job role must be named: an empty request clears nothing');
check(!staffJobRoleSchema.safeParse({ role: null, department: 'x' }).success, 'unknown fields are refused');
check(staffJobRoleSchema.safeParse({ role: null, note: `  ${'x'.repeat(500)} ` }).data?.note?.length === 500 && !staffJobRoleSchema.safeParse({ role: null, note: 'x'.repeat(501) }).success, 'a note of up to 500 characters can go with it');
{
  const id = '11111111-1111-4111-8111-111111111111';
  const { repository, called } = fakeClient([{ data: person(id, 'TEAM_HEAD'), error: null }]);
  await new UserService(repository, {} as never).setJobRole({ id: 'me', role: 'SUPER_ADMIN' } as Actor, id, { role: null, note: 'Left Sales' });
  check(JSON.stringify(called[0]?.args) === JSON.stringify({ p_profile: id, p_job_role: null, p_note: 'Left Sales' }), 'the note reaches the database', called);
}
{
  const id = '11111111-1111-4111-8111-111111111111';
  for (const role of ['TEAM_HEAD', 'TEAM_MEMBER'] as const) {
    const { repository, asked, called } = fakeClient([]);
    const error = await thrown(() => new UserService(repository, {} as never).setJobRole({ id: 'me', role } as Actor, id, { role: 'TELECALLER' }));
    check(error?.code === 'FORBIDDEN' && asked.length === 0 && called.length === 0, `a ${role === 'TEAM_HEAD' ? 'Team Lead' : 'Team Member'} is refused before the database is asked`, { error, called });
  }
  const { repository, called } = fakeClient([{ data: person(id, 'SUPER_ADMIN'), error: null }]);
  const error = await thrown(() => new UserService(repository, {} as never).setJobRole({ id: 'me', role: 'DEPARTMENT_HEAD' } as Actor, id, { role: 'TELECALLER' }));
  check(error?.code === 'FORBIDDEN' && called.length === 0, 'the Managing Director\'s own account is never changed', { error, called });
}

// --- the Job role box of Change role / team: what each position offers, and what it opens on
const offered = (role: Role, side: TeamDivision | null) => jobRoleChoices(role, side).map(j => JOB_ROLE_LABELS[j]).join(', ');
check(offered('TEAM_MEMBER', 'SALES') === 'Sales Executive, Telecaller, Business Associate, Influencer, Visit Sales, Business Partner', 'a Team Member of a Sales team: Sales Executive and the five Sales roles', offered('TEAM_MEMBER', 'SALES'));
for (const role of ['TEAM_HEAD', 'DEPARTMENT_HEAD'] as const) {
  check(offered(role, 'SALES') === 'Not assigned, Business Associate, Telecaller, Sales Executive', `a Sales ${role === 'TEAM_HEAD' ? 'Team Lead' : 'Department Head'}: the three job roles, or none`, offered(role, 'SALES'));
}
check(offered('TEAM_MEMBER', 'SUPPORT') === 'Support Team Member, Technical Consultant, Meta Verifier', 'a Team Member of a Support team: a regular member or one of the two Support positions', offered('TEAM_MEMBER', 'SUPPORT'));
check([['TEAM_HEAD', 'SUPPORT'], ['DEPARTMENT_HEAD', 'SUPPORT'], ['TEAM_MEMBER', 'GENERAL'], ['TEAM_HEAD', 'GENERAL'], ['TEAM_MEMBER', null], ['DEPARTMENT_HEAD', null], ['SUPER_ADMIN', 'SALES']]
  .every(([role, side]) => offered(role as Role, side as TeamDivision | null) === ''), 'nobody else has a job role: Support Team Leads and heads, other teams, no team yet');

// the department whose people are shown: Alpha has both sides; the office, International and Amuwa Design Studio are the three that differ
const teamsOf = (...divisions: TeamDivision[]) => divisions.map(division => ({ division }));
const alpha = { slug: 'alpha', teams: teamsOf('SALES', 'SUPPORT') }, office = { slug: 'office', teams: teamsOf('GENERAL') };
const abroad = { slug: 'international', teams: teamsOf('GENERAL') }, studio = { slug: 'designstudio', teams: teamsOf('SALES', 'SUPPORT', 'GENERAL') };
check(departmentHasSales(alpha.slug, alpha.teams) && departmentHasSales(abroad.slug, abroad.teams) && !departmentHasSales(office.slug, office.teams), 'Sales work: a Sales team, or one team for Sales and Support together');
check(!departmentHasSales(studio.slug, studio.teams), 'never Amuwa Design Studio, although it still has an old Sales team');
check(headSide({ headDivision: 'SALES' }, office) === 'SALES' && headSide({ headDivision: 'SUPPORT' }, alpha) === 'SUPPORT', 'a Department Head works on the side they are labelled with');
check(headSide({ headDivision: null }, alpha) === 'SALES' && headSide({ headDivision: null }, abroad) === 'SALES' && headSide({ headDivision: null }, office) === null && headSide({ headDivision: null }, studio) === null,
  'with no side set they count as Sales where Sales work is done');
check(headSide({ headDivision: 'SALES', isOperationsHead: true }, alpha) === null, 'a CEO has no side');

const staff = (role: Role, division: TeamDivision | null, more: Partial<Profile> = {}) =>
  ({ role, status: 'ACTIVE', team: division && { id: 't', name: division, division }, department: { id: 'd', name: 'Alpha', slug: 'alpha' }, jobRole: null, ...more }) as Profile;
const placedIn = (shown: { slug: string }) => ({ department: { id: 'd', name: shown.slug, slug: shown.slug } });
const now = (p: Profile, shown = alpha) => { const j = currentJobRole(p, shown); return j && JOB_ROLE_LABELS[j]; };
check(now(staff('TEAM_MEMBER', 'SALES')) === 'Sales Executive' && now(staff('TEAM_MEMBER', 'SALES', { salesSubRole: 'INFLUENCER' })) === 'Influencer', 'a Sales Team Member works as their Sales role');
check(now(staff('TEAM_MEMBER', 'SUPPORT')) === 'Support Team Member' && now(staff('TEAM_MEMBER', 'SUPPORT', { isMetaVerifier: true })) === 'Meta Verifier'
  && now(staff('TEAM_MEMBER', 'SUPPORT', { isTechnicalConsultant: true })) === 'Technical Consultant', 'a Support Team Member as their position');
check(now(staff('TEAM_HEAD', 'SALES')) === 'Not assigned' && now(staff('TEAM_HEAD', 'SALES', { jobRole: 'TELECALLER' })) === 'Telecaller', 'a Sales Team Lead as their job role');
check(now(staff('DEPARTMENT_HEAD', null, { jobRole: 'BUSINESS_ASSOCIATE' })) === 'Business Associate' && now(staff('DEPARTMENT_HEAD', null, { headDivision: 'SALES' }), office) === 'Not assigned', 'so does a Department Head, who has no team');
check([staff('TEAM_HEAD', 'SUPPORT'), staff('TEAM_MEMBER', 'GENERAL'), staff('DEPARTMENT_HEAD', null, { headDivision: 'SUPPORT' }), staff('DEPARTMENT_HEAD', null, { isOperationsHead: true })].every(p => now(p) === null)
  && now(staff('DEPARTMENT_HEAD', null), office) === null, 'the others have none');
const older = (p: Profile) => { const { jobRole: _, ...rest } = p; return rest as Profile; };
check(now(older(staff('TEAM_HEAD', 'SALES'))) === null && now(older(staff('TEAM_MEMBER', 'SALES'))) === 'Sales Executive', 'a database without job roles: Team Members still have their Sales role, a Team Lead has nothing');

// departments that differ
const mayBe = (p: Profile, side: TeamDivision | null, role: Role = p.role) => offeredJobRoles(p, role, side).map(j => JOB_ROLE_LABELS[j]).join(', ');
const LEAD_JOB_ROLES = 'Not assigned, Business Associate, Telecaller, Sales Executive';
const abroadHead = staff('DEPARTMENT_HEAD', null, placedIn(abroad)), studioHead = staff('DEPARTMENT_HEAD', null, placedIn(studio)), officeHead = staff('DEPARTMENT_HEAD', null, placedIn(office));
check(now(abroadHead, abroad) === 'Not assigned' && mayBe(abroadHead, headSide(abroadHead, abroad)) === LEAD_JOB_ROLES, 'the head of International or Reseller can have a job role: their one team does Sales too');
check(now(studioHead, studio) === null && mayBe(studioHead, headSide(studioHead, studio)) === '' && now(studioHead, alpha) === null, 'the head of Amuwa Design Studio cannot, in no department\'s list');
check(now(staff('TEAM_HEAD', 'SALES', placedIn(studio)), studio) === null, 'nor can a Team Lead left in its old Sales team');
const wasGiven = { ...studioHead, jobRole: 'BUSINESS_ASSOCIATE' as const };
check(now(wasGiven, studio) === 'Business Associate' && staffJobRoleText(wasGiven, studio) === 'Business Associate' && mayBe(wasGiven, null) === 'Not assigned, Business Associate',
  'one that was given to its head by SQL is shown and can be taken away, not exchanged');
check(now({ ...officeHead, jobRole: 'BUSINESS_ASSOCIATE' }, office) === 'Business Associate' && mayBe({ ...officeHead, jobRole: 'BUSINESS_ASSOCIATE' }, null) === LEAD_JOB_ROLES,
  'a head who has one shows it and can change it or lose it, whatever teams the department has');
check(mayBe({ ...officeHead, jobRole: 'BUSINESS_ASSOCIATE' }, 'GENERAL', 'TEAM_HEAD') === '' && mayBe({ ...officeHead, jobRole: 'BUSINESS_ASSOCIATE' }, null, 'TEAM_HEAD') === ''
  && mayBe(staff('TEAM_HEAD', 'SALES', { jobRole: 'BUSINESS_ASSOCIATE' }), null, 'DEPARTMENT_HEAD') === '', 'but it is not offered in a new position without Sales: it is not brought along there');
check(mayBe(older(staff('TEAM_HEAD', 'SALES')), 'SALES') === '' && mayBe(older(staff('TEAM_HEAD', 'SALES')), 'SALES', 'TEAM_MEMBER') === offered('TEAM_MEMBER', 'SALES'), 'a database without job roles offers them to Team Members only');

const opensOn = (p: Profile, role: Role, side: TeamDivision | null, picked: Parameters<typeof jobRoleFor>[1] = null) => { const j = jobRoleFor(offeredJobRoles(p, role, side), picked, currentJobRole(p, alpha)); return j && JOB_ROLE_LABELS[j]; };
const associate = staff('TEAM_MEMBER', 'SALES', { salesSubRole: 'BUSINESS_ASSOCIATE' });
check(opensOn(associate, 'TEAM_HEAD', 'SALES') === 'Business Associate' && opensOn(associate, 'DEPARTMENT_HEAD', 'SALES') === 'Business Associate', 'a promotion keeps the job role');
check(opensOn(staff('TEAM_MEMBER', 'SALES', { salesSubRole: 'INFLUENCER' }), 'TEAM_HEAD', 'SALES') === 'Not assigned', 'an Influencer made Team Lead: Not assigned, since Team Leads cannot be one');
check(opensOn(staff('TEAM_HEAD', 'SALES', { jobRole: 'BUSINESS_ASSOCIATE' }), 'TEAM_MEMBER', 'SALES') === 'Business Associate', 'a Team Lead made Team Member keeps it as well');
check(opensOn(staff('TEAM_HEAD', 'SALES'), 'TEAM_MEMBER', 'SALES') === 'Sales Executive' && opensOn(associate, 'TEAM_MEMBER', 'SUPPORT') === 'Support Team Member', 'where nothing can be kept, the first choice of the position');
check(opensOn(associate, 'TEAM_MEMBER', 'SALES', 'TELECALLER') === 'Telecaller' && opensOn(associate, 'TEAM_MEMBER', 'SUPPORT', 'TELECALLER') === 'Support Team Member'
  && opensOn(associate, 'TEAM_HEAD', 'SALES', 'META_VERIFIER') === 'Business Associate', 'what was picked counts wherever the position offers it, and nothing invalid is ever chosen');
check(opensOn(associate, 'TEAM_HEAD', 'SUPPORT', 'TELECALLER') === null, 'no box, no job role');

// --- the staff list
check(staffJobRoleText(staff('TEAM_HEAD', 'SALES', { jobRole: 'BUSINESS_ASSOCIATE' }), alpha) === 'Business Associate' && staffJobRoleText(staff('DEPARTMENT_HEAD', null), alpha) === 'Job role not assigned', 'the staff list shows the job role of a Sales Team Lead or Department Head, or that there is none');
check([staff('TEAM_MEMBER', 'SALES'), staff('TEAM_HEAD', 'SUPPORT'), staff('DEPARTMENT_HEAD', null, { headDivision: 'SUPPORT' }), older(staff('TEAM_HEAD', 'SALES'))].every(p => staffJobRoleText(p, alpha) === null),
  'nothing for a Team Member (the list has their Sales role already), Support, or a database without job roles');
check(staffJobRoleText(staff('TEAM_HEAD', 'SALES', { status: 'SUSPENDED' }), alpha) === null && staffJobRoleText(staff('TEAM_HEAD', 'SALES', { status: 'SUSPENDED', jobRole: 'TELECALLER' }), alpha) === 'Telecaller',
  'a suspended person is not called "not assigned": only active people can be given one');
check(staffJobRoleText(abroadHead, abroad) === null && staffJobRoleText({ ...abroadHead, jobRole: 'BUSINESS_ASSOCIATE' }, abroad) === 'Business Associate' && staffJobRoleText(studioHead, studio) === null,
  'International and Reseller heads are not asked for one, and Amuwa Design Studio has none');

console.log(`=== JOB ROLE CHOICE CHECKS PASSED (${passed}) ===`);
