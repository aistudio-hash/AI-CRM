// Which dashboard each employee opens: a Sales Team Member (no other Sales role) works in the unified Sales dashboard (the Business Associate
// dashboard); every other dashboard is unchanged, and the old Sales Team Member address redirects safely.
import { SALES_EXECUTIVE_LABEL, SALES_ROLE_DEFINITIONS, SALES_SUB_ROLES, SALES_SUB_ROLE_LABELS, salesRoleLabel } from '../../shared/contracts.js';
import { defaultDashboardLabel, toAuthUser } from '../../src/lib/auth/roleMapping.js';
import { getRedirectForRole, validateRouteAccess, type ParsedRoute } from '../../src/utils/router.js';
import { salesSubRoleSchema } from '../../shared/validation.js';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const profile = (over: Record<string, unknown>) => ({
  id: 'u1', fullName: 'Test User', email: 'u@example.com', role: 'TEAM_MEMBER', status: 'ACTIVE', salesSubRole: null,
  department: { id: 'd1', name: 'Wabastore', slug: 'wabastore' }, team: { id: 't1', name: 'Sales A', division: 'SALES' }, ...over
}) as any;
const route = (type: ParsedRoute['type'], paramId?: string): ParsedRoute => ({ path: '/x', type, paramId });

const salesMember = toAuthUser(profile({}));
check(salesMember.role === 'business-associate', 'a Sales Team Member with no Sales role works in the unified Sales (Business Associate) dashboard');
check(getRedirectForRole(salesMember) === '/business-associate/dashboard/u1', 'and signs in there');
check(toAuthUser(profile({ salesSubRole: 'BUSINESS_ASSOCIATE' })).role === 'business-associate', 'a Business Associate does too');
check(toAuthUser(profile({ salesSubRole: 'TELECALLER' })).role === 'telecaller', 'a Telecaller keeps the Telecaller dashboard');
check(toAuthUser(profile({ salesSubRole: 'SOMETHING_ELSE' })).role === 'sales-role', 'a Sales role without a dashboard keeps the notice page');
check(toAuthUser(profile({ team: { id: 't2', name: 'Support', division: 'SUPPORT' } })).role === 'support-member', 'a Support member keeps the Support dashboard');
check(toAuthUser(profile({ team: null, department: { id: 'd9', name: 'Delivery', slug: 'delivery' } })).role === 'team-member', 'a team member outside Sales keeps the Team Member dashboard');
check(toAuthUser(profile({ role: 'TEAM_HEAD' })).role === 'team-lead', 'a Sales Team Lead keeps the Team Lead dashboard');
check(toAuthUser(profile({ role: 'DEPARTMENT_HEAD', headDivision: 'SALES' })).role === 'sales-head', 'the Sales Department Head keeps theirs');
check(toAuthUser(profile({ department: { id: 'a', name: 'Accounts', slug: 'accounts' }, team: null })).role === 'accounts-staff', 'Accounts staff keep theirs');
check(toAuthUser(profile({ department: { id: 'h', name: 'HR', slug: 'hr' }, team: null })).role === 'hr', 'and HR');

// the old Sales Team Member address
check(validateRouteAccess(salesMember, route('team-member', 'u1')).redirectTo === '/business-associate/dashboard/u1', 'the old /team-member/dashboard address redirects to the unified dashboard');
check(validateRouteAccess(salesMember, route('business-associate', 'u1')).allowed === true, 'their own unified dashboard opens');
check(validateRouteAccess(salesMember, route('business-associate', 'someone-else')).redirectTo === '/business-associate/dashboard/u1', 'someone else\'s does not');
check(validateRouteAccess(salesMember, route('telecaller', 'u1')).allowed === false && validateRouteAccess(salesMember, route('sales-head', 'u1')).allowed === false, 'nor any other dashboard');

// everyone else is unchanged
const outside = toAuthUser(profile({ team: null, department: { id: 'd9', name: 'Delivery', slug: 'delivery' } }));
check(validateRouteAccess(outside, route('team-member', 'u1')).allowed === true, 'a team member outside Sales still opens the Team Member dashboard');
check(validateRouteAccess(outside, route('business-associate', 'u1')).allowed === false, 'and cannot open the Sales dashboard');
const tl = toAuthUser(profile({ role: 'TEAM_HEAD' }));
check(validateRouteAccess(tl, route('business-associate', 'u1')).allowed === false, 'a Team Lead cannot open it either');
const tc = toAuthUser(profile({ salesSubRole: 'TELECALLER' }));
check(validateRouteAccess(tc, route('business-associate', 'u1')).allowed === false, 'nor a Telecaller');


// who is a Sales Executive and who is a Business Associate (defined once, in shared/contracts.ts)
check(salesRoleLabel(null) === 'Sales Executive' && salesRoleLabel(undefined) === SALES_EXECUTIVE_LABEL, 'a Sales Team Member with no Sales role is a Sales Executive');
check(salesRoleLabel('BUSINESS_ASSOCIATE') === 'Business Associate' && salesRoleLabel('TELECALLER') === 'Telecaller', 'a Business Associate (and every other Sales role) keeps its own name');
check(SALES_SUB_ROLES.every(r => !!SALES_SUB_ROLE_LABELS[r]) && !(SALES_SUB_ROLES as readonly string[]).includes('SALES_EXECUTIVE'), 'Sales Executive is not a stored role: nothing in the database changes, "no Sales role" is the Sales Executive');
check(SALES_ROLE_DEFINITIONS.SALES_EXECUTIVE.label === 'Sales Executive' && SALES_ROLE_DEFINITIONS.BUSINESS_ASSOCIATE.label === 'Business Associate'
  && /no special Sales role/.test(SALES_ROLE_DEFINITIONS.SALES_EXECUTIVE.who) && /Business Associate role/.test(SALES_ROLE_DEFINITIONS.BUSINESS_ASSOCIATE.who)
  && /BA Tasks/.test(SALES_ROLE_DEFINITIONS.BUSINESS_ASSOCIATE.does) && !/BA Tasks/.test(SALES_ROLE_DEFINITIONS.SALES_EXECUTIVE.does), 'the two roles are defined: who they are and what the Business Associate does on top');
const label = (sub: any, division: any = 'SALES') => defaultDashboardLabel('TEAM_MEMBER', division, 'Wabastore', false, 'wabastore', sub);
check(/^Sales Executive Dashboard/.test(label(null)) && !/Sales Dashboard/.test(label(null)), 'the dashboard of a Sales Executive is named for the role', label(null));
check(/^Business Associate Dashboard/.test(label('BUSINESS_ASSOCIATE')) && /^Telecaller Dashboard/.test(label('TELECALLER')), 'a Business Associate and a Telecaller keep their names');
check(/^Support Team Member Dashboard/.test(label(null, 'SUPPORT')), 'a Support member keeps theirs');
// both open the very same dashboard
check(getRedirectForRole(toAuthUser(profile({ salesSubRole: 'BUSINESS_ASSOCIATE' }))) === getRedirectForRole(salesMember), 'a Sales Executive and a Business Associate open the same dashboard address');

// Visit Sales was removed (20270403000100): the Sales Executive (no Sales role) does the field visits
check(!(SALES_SUB_ROLES as readonly string[]).includes('VISIT_SALES') && SALES_SUB_ROLES.join() === 'TELECALLER,BUSINESS_ASSOCIATE,INFLUENCER,BUSINESS_PARTNER',
  'the Sales roles are Telecaller, Business Associate, Influencer and Business Partner (no Visit Sales)');
check(!salesSubRoleSchema.safeParse({ role: 'VISIT_SALES' }).success && salesSubRoleSchema.safeParse({ role: null }).success,
  'setting Visit Sales is refused; no Sales role (Sales Executive) is accepted');
check(!Object.values(SALES_SUB_ROLE_LABELS).includes('Visit Sales'), 'no screen offers "Visit Sales"');
console.log(`=== SALES DASHBOARD ROUTING TESTS PASSED (${passed}) ===`);
