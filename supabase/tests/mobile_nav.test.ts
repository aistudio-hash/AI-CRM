// The phone bottom bar and the explained "More" menu (src/components/layout/mobileNav.ts): which four pages a role's bar shows, picked
// from the menu the dashboard already builds, and the one-line descriptions of the menu items.
import { BOTTOM_BAR_PREFERENCES, NAV_DESCRIPTIONS, describeNav, offersCrocodial, pickBottomItems, type BottomBarRole } from '../../src/components/layout/mobileNav';
import type { ShellNavGroup } from '../../src/components/layout/shell';
import { salesHeadNavGroups } from '../../src/components/sales-head/salesHeadNav';
import { unifiedMenu, type UnifiedWho } from '../../src/components/unified/unifiedNav';

let passed = 0;
const check = (ok: boolean, name: string) => { if (!ok) { console.error('not ok -', name); process.exit(1); } passed++; console.log('ok -', name); };

const Icon = () => null;
const item = (id: string, label = id) => ({ id, label, icon: Icon });
const groups: ShellNavGroup[] = [
  { items: [item('__attendance', 'Attendance'), item('home', 'Home')] },
  { label: 'Sales', items: [item('leads', 'Leads'), { id: 'fv', label: 'Field Visit', icon: Icon, children: [{ id: 'fv-add', label: 'Add Lead' }, { id: 'fv-mine', label: 'My Field Visits' }] }, item('demos', 'My Demos')] },
  { label: 'Work', items: [item('tasks', 'Tasks')] }
];
const ids = (xs: { id: string }[]) => xs.map(x => x.id).join(',');

check(ids(pickBottomItems(groups, ['home', 'leads', 'missing', '__attendance'])) === 'home,leads,__attendance,fv-add',
  'unknown preferred ids are skipped and the bar is filled from the menu in order (a parent gives its first page)');
const fv = pickBottomItems(groups, ['fv'])[0];
check(fv.id === 'fv-add' && fv.label === 'Field Visit', 'a preferred parent opens its first page, labelled with the parent');
const dup = pickBottomItems(groups, ['home', 'home', 'leads']);
check(new Set(dup.map(d => d.id)).size === dup.length && dup.length === 4, 'never a duplicate, still four entries');
check(ids(pickBottomItems([{ items: [item('home')] }], [])) === 'home', 'a short menu is never padded');
check(pickBottomItems(groups, [], 2).length === 2, 'max limits the bar');

const descriptions = Object.entries(NAV_DESCRIPTIONS);
check(descriptions.length > 30, 'descriptions exist for the common menu items');
for (const [id, d] of descriptions) check(d.trim().length > 0 && d.endsWith('.') && d.length <= 90, `description of ${id} is one short sentence`);
for (const [role, list] of Object.entries(BOTTOM_BAR_PREFERENCES)) {
  // a list may name fall-backs after the first four (a connected head has My Crocodial Activity instead of the Crocodial page)
  check(list.length >= 4 && new Set(list).size === list.length, `${role}: distinct preferred items`);
  for (const id of list) check(describeNav(id) !== undefined, `${role}: preferred ${id} has a description`);
}
check(describeNav('__attendance') !== undefined, 'Attendance is described');
check(describeNav('no-such-id') === undefined, 'an unknown id has no description');

// the shell puts its shared entries in front of the dashboard's own menu (Attendance, Meetings, Notice Board, Wallet)
const SHARED = ['__attendance', '__meetings', '__notices', '__wallet'].map(id => item(id));
const withShared = (g: ShellNavGroup[]): ShellNavGroup[] => [{ items: [...SHARED, ...(g[0] && !g[0].label ? g[0].items : [])] }, ...(g[0] && !g[0].label ? g.slice(1) : g)];
const barIds = (g: ShellNavGroup[], role: BottomBarRole) => pickBottomItems(withShared(g), BOTTOM_BAR_PREFERENCES[role]).map(b => b.id);
// the real menus: every preferred first choice the menu has is on the bar, and the shell's shared entries fill only what is left
const noIcon = (() => null) as never;
const salesHead = (o: { crocodialSelf?: boolean; crocodialTeam?: boolean; operationsHead?: boolean }) => salesHeadNavGroups({
  operationsHead: false, crocodialSelf: false, crocodialTeam: false, pendingUpdates: 0, ...o,
  reportsNav: { id: 'work-reports', label: 'Reports', icon: noIcon }, issuesNav: { id: 'raise-issue', label: 'Raise an Issue', icon: noIcon }, chatNav: { id: 'chat', label: 'Chat', icon: noIcon } });
check(barIds(salesHead({}), 'SALES_HEAD').join() === 'overview,leads-list,my-leads,crocodial-section', 'Sales head, nothing connected: Overview, Leads, My Leads, Crocodial', barIds(salesHead({}), 'SALES_HEAD'));
check(barIds(salesHead({ crocodialTeam: true }), 'SALES_HEAD').join() === 'overview,leads-list,my-leads,crocodial', 'Sales head overseeing connected people: their Crocodial page');
check(barIds(salesHead({ crocodialSelf: true }), 'SALES_HEAD').join() === 'overview,leads-list,my-leads,crocodial-me', 'Sales head connected: My Crocodial Activity');
const unified = (who: UnifiedWho): ShellNavGroup[] => unifiedMenu(who).map(g => ({ label: g.label, items: g.items.map(i => ({ ...i, icon: noIcon })) }));
for (const who of ['HEAD', 'LEAD', 'MEMBER'] as UnifiedWho[]) {
  check(barIds(unified(who), 'UNIFIED').join() === 'overview,sales-leads,support-customers,crocodial-section', `unified ${who}: Overview, My Leads, Customers, Crocodial`, barIds(unified(who), 'UNIFIED'));
}

// each role's menu ids (as its dashboard builds them) resolve to four distinct pages
const menu = (list: string[]): ShellNavGroup[] => [{ items: ['__attendance', '__meetings', '__notices', '__wallet', ...list].map(id => item(id)) }];
const ROLE_MENUS: Record<BottomBarRole, string[]> = {
  TELECALLER: ['home', 'tasks', 'leads', 'demos', 'call-performance', 'crocodial-section'],
  BUSINESS_ASSOCIATE: ['home', 'leads', 'potential', 'onboarding', 'customers', 'demos', 'crocodial-section'],
  SALES_MEMBER: ['home', 'leads', 'potential', 'customers', 'tasks', 'crocodial-section'],
  SUPPORT_MEMBER: ['customers', 'my-clients', 'tasks', 'tickets', 'invoices', 'crocodial-section'],
  TEAM_LEAD: ['overview', 'customers', 'assigned-tasks', 'performance', 'crocodial-section'],
  SUPPORT_LEAD: ['dashboard', 'customers', 'tickets', 'tasks', 'crocodial-section'],
  SALES_HEAD: ['overview', 'leads', 'my-leads-group', 'crocodial-section'],
  DEPARTMENT_HEAD: ['overview', 'leads', 'customers', 'team', 'crocodial-section'],
  UNIFIED: ['overview', 'sales-my-leads', 'support-customers', 'crocodial-section']
};
for (const [role, list] of Object.entries(ROLE_MENUS) as [BottomBarRole, string[]][]) {
  const bar = pickBottomItems(menu(list), BOTTOM_BAR_PREFERENCES[role]);
  check(bar.length === 4 && new Set(bar.map(b => b.id)).size === 4, `${role}: four distinct pages`);
}
// Team Lead's "My Leads" is a parent: its first page is used
const tl = pickBottomItems([{ items: [item('overview'), item('customers'), { id: 'my-leads-group', label: 'My Leads', icon: Icon, children: [{ id: 'my-leads', label: 'Leads' }] }, item('crocodial-section')] }], BOTTOM_BAR_PREFERENCES.TEAM_LEAD);
check(ids(tl) === 'overview,customers,my-leads,crocodial-section', 'Team Lead: My Leads opens its Leads page');
const tlConnected = pickBottomItems([{ items: [item('overview'), item('customers'), { id: 'my-leads-group', label: 'My Leads', icon: Icon, children: [{ id: 'my-leads', label: 'Leads' }] }, item('crocodial-me'), item('crocodial')] }], BOTTOM_BAR_PREFERENCES.TEAM_LEAD);
check(ids(tlConnected) === 'overview,customers,my-leads,crocodial', 'Team Lead connected: the team\'s Crocodial page takes the slot');
// a Sales Team Member works in the Business Associate dashboard: its menu ids
const baMember = pickBottomItems(withShared([{ label: 'Overview', items: [item('home')] }, { label: 'Sales & Leads', items: [{ id: 'leads-group', label: 'Leads', icon: Icon, children: [{ id: 'leads', label: 'Leads' }] }, item('customers'), item('crocodial-section')] }]), BOTTOM_BAR_PREFERENCES.SALES_MEMBER);
check(ids(baMember) === 'home,leads,crocodial-section,__attendance', 'Sales Team Member (BA dashboard): Home, Leads, Crocodial, Attendance');

// the Crocodial entry is for Sales and Support people only (HR, Accounts, other departments do not use the calling app)
check(offersCrocodial('SALES') && offersCrocodial('SUPPORT'), 'Sales and Support get the Crocodial entry');
check(!offersCrocodial(null) && !offersCrocodial(undefined) && !offersCrocodial('OTHER'), 'nobody else does');

console.log(`${passed} checks passed`);
