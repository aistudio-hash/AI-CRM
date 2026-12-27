/**
 * The Sales Executive / Business Associate menu (src/components/business-associate/baNav.ts; design
 * docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.3 and Appendix A): the five phone tabs of each role, every page
 * of the old menu still reachable (as a page or through an alias), the Business Associate pages kept from a Sales Executive unless they have
 * held a hand-over, old addresses landing on the new tabs, and the new names.
 */
import { baMenu } from '../../src/components/business-associate/baNav.js';
import { allPages, pageFromPath, pathOfPage, resolvePage, validateMenu, workspaceOfPage } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const ba = baMenu({ businessAssociate: true, showDemos: true });
const se = baMenu({ businessAssociate: false, showDemos: false });
const seHeld = baMenu({ businessAssociate: false, showDemos: true });
for (const [name, m] of [['Business Associate', ba], ['Sales Executive', se], ['Sales Executive who held a hand-over', seHeld]] as const) {
  validateMenu(m);
  check(true, `${name}: the menu passes the model's checks`);
}

const tabLabels = (m: typeof ba) => m.mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
check(JSON.stringify(tabLabels(se)) === JSON.stringify(['Home', 'Visits', 'Add lead', 'Crocodial', 'Tasks']), 'Sales Executive phone tabs: Home, Visits, Add lead, Crocodial, Tasks', tabLabels(se));
check(JSON.stringify(tabLabels(ba)) === JSON.stringify(['Home', 'Leads', 'Appointo', 'Crocodial', 'Tasks']), 'Business Associate phone tabs: Home, Leads, Appointo, Crocodial, Tasks', tabLabels(ba));
check(se.mobileTabs[2].page === 'fv-add', 'the Add lead tab opens the field-visit Add Lead form');
check(se.mobileTabs[4].workspace === 'my-tasks' && ba.mobileTabs[4].workspace === 'my-tasks', 'the Tasks tab is My tasks (work from the manager)');

// every page of the old menu (NAV and FIELD_VISIT_NAV of the dashboard before the redesign)
const OLD_IDS = ['home', 'leads', 'potential', 'onboarding', 'part-payments', 'customers', 'follow-ups', 'work-tasks', 'fv-overview', 'fv-assigned', 'fv-add', 'fv-all', 'fv-mine',
  'fv-department', 'fv-accounts', 'fv-returned', 'fv-my-visits', 'fv-history', 'calendar', 'quotations', 'assigned-leads', 'demo-management', 'tasks', 'quotation', 'demos',
  'scope', 'demo-languages', 'subscriptions', 'invoices', 'delivery', 'chat', 'notifications', 'work-reports', 'raise-issue', 'settings', 'digital-profile', 'research', 'income'];
const lost = OLD_IDS.filter(id => id !== 'home' && resolvePage(ba, id, 'home') === 'home');
check(lost.length === 0, 'Business Associate: every page of the old menu is still reachable', lost);
const BA_ONLY = ['assigned-leads', 'demo-management', 'tasks', 'demos', 'scope', 'demo-languages'];
const seLost = OLD_IDS.filter(id => id !== 'home' && !BA_ONLY.includes(id) && resolvePage(se, id, 'home') === 'home');
check(seLost.length === 0, 'Sales Executive: every page of the old menu but the Business Associate ones is still reachable', seLost);
check(BA_ONLY.every(id => resolvePage(se, id, 'home') === 'home'), 'Sales Executive who never held a hand-over: the Business Associate pages open Home');
check(BA_ONLY.filter(id => id !== 'demo-languages').every(id => workspaceOfPage(seHeld, resolvePage(seHeld, id, 'home'))?.id === 'demos'), 'one who held a hand-over finds them under Appointo');
check(resolvePage(seHeld, 'demo-languages', 'home') === 'home' && resolvePage(se, 'demo-languages', 'home') === 'home', 'demo languages are for Business Associates only (demos are matched to them)');
check(resolvePage(se, 'quotation', 'home') === 'quotations', 'a Sales Executive\'s old "Quotation" opens Quotations');
check(workspaceOfPage(seHeld, 'quotation')?.id === 'quotations' && workspaceOfPage(ba, 'quotation')?.id === 'quotations', 'hand-over quotations are Quotations › Mine');

// the merged workspaces
const tabsOf = (m: typeof ba, id: string) => m.groups.flatMap(g => g.workspaces).find(w => w.id === id)?.tabs.map(t => t.label) ?? [];
// Appointo V1: a Sales Executive who never held a hand-over has Appointo with My appointments only (the demos of the leads they added)
check(JSON.stringify(tabsOf(se, 'demos')) === JSON.stringify(['My appointments']) && pathOfPage(se, 'appointments') === 'demos', 'a Sales Executive\'s Appointo is My appointments only', tabsOf(se, 'demos'));
check(WORKSPACES.demos.label === 'Appointo' && WORKSPACES.demos.segment === 'demos', 'the workspace is called Appointo and keeps its /demos address');
check(JSON.stringify(tabsOf(ba, 'demos')) === JSON.stringify(['To schedule', 'Upcoming', 'History', 'Meeting notes', 'Dashboard', 'My availability']),
  'Appointo: To schedule, Upcoming, History, Meeting notes, Dashboard, My availability (the handed-over leads are Sales pipeline › My clients)', tabsOf(ba, 'demos'));
check(pathOfPage(ba, 'demos') === 'demos/scheduled' && pathOfPage(ba, 'demos-done') === 'demos/done', 'Upcoming and History keep the addresses of Scheduled and Done');
check(JSON.stringify(tabsOf(seHeld, 'demos')) === JSON.stringify(['To schedule', 'Upcoming', 'History', 'All handovers', 'Board', 'Project scope', 'My appointments']),
  'one who held a hand-over also has My appointments', tabsOf(seHeld, 'demos'));
check(!tabsOf(seHeld, 'demos').includes('Dashboard'), 'the demo dashboard is for Business Associates only (demos are booked with them)');
check(JSON.stringify(tabsOf(ba, 'pipeline')) === JSON.stringify(['My clients', 'Leads', 'Potential customers', 'Onboarding', 'Payment status']), 'Sales pipeline: My clients first, then Leads, Potential customers, Onboarding, Payment status');
check(JSON.stringify(tabsOf(se, 'pipeline')) === JSON.stringify(['Leads', 'Potential customers', 'Onboarding', 'Payment status']), 'a Sales Executive\'s Sales pipeline is unchanged');
check(JSON.stringify(tabsOf(se, 'field-visits')) === JSON.stringify(['Overview', 'Leads I added', 'Assigned', 'My visits', 'History']), 'Field visits: Overview, Leads I added, Assigned, My visits, History', tabsOf(se, 'field-visits'));
check(JSON.stringify(tabsOf(ba, 'field-visits')) === JSON.stringify(tabsOf(se, 'field-visits')), 'a Business Associate has the same Field visits tabs');
check(pathOfPage(se, 'fv-added') === 'field-visits/added' && pageFromPath(se, ['field-visits', 'added'], 'home') === 'fv-added', 'Leads I added has an address (project 2)');
check(JSON.stringify(tabsOf(ba, 'quotations')) === JSON.stringify(['Mine', 'Web proposals', 'All I can see']), 'Quotations for a Business Associate: Mine, Web proposals, All I can see');
check(pathOfPage(ba, 'proposals') === 'quotations/proposals', 'Web proposals has its own address');
check(workspaceOfPage(ba, 'research')?.id === 'research' && pathOfPage(ba, 'research') === 'research' && pageFromPath(ba, ['research'], 'home') === 'research',
  'Business research is in the Business Associate menu, at its old address');
check(!workspaceOfPage(se, 'research') && pageFromPath(se, ['research'], 'home') === 'research', 'a Sales Executive still opens Business research by address, not from the menu');
check(JSON.stringify(tabsOf(ba, 'crocodial')) === JSON.stringify(['My calls', 'Crocodial leads', 'Assigned clients']), 'Crocodial for a Business Associate: My calls, Crocodial leads, Assigned clients', tabsOf(ba, 'crocodial'));
check(JSON.stringify(tabsOf(se, 'crocodial')) === JSON.stringify(['My calls', 'Crocodial leads']), 'Crocodial for a Sales Executive: My calls, Crocodial leads');
// My availability (migration 20270419000100): a Business Associate's own calendar; Appointo V1 moved it into Appointo, its old address still opens it
check(workspaceOfPage(ba, 'availability')?.id === 'demos' && pathOfPage(ba, 'availability') === 'demos/availability' && pageFromPath(ba, ['availability'], 'home') === 'availability'
  && pageFromPath(ba, ['demos', 'availability'], 'home') === 'availability', 'My availability is Appointo › My availability, and /availability still opens it');
check(!ba.groups.some(g => g.workspaces.some(w => w.id === 'availability')), 'My availability is no longer a workspace of its own');
check(resolvePage(se, 'appointments', 'home') === 'appointments' && resolvePage(ba, 'appointments', 'home') === 'home', 'My appointments is a Sales Executive page');
check(resolvePage(se, 'availability', 'home') === 'home' && resolvePage(seHeld, 'availability', 'home') === 'home' && resolvePage(se, 'demo-board', 'home') === 'home'
  && resolvePage(se, 'crocodial-assigned', 'home') === 'home', 'a Sales Executive has no availability calendar, demo dashboard or assigned-client calls');
check(pathOfPage(ba, 'demo-board') === 'demos/dashboard' && pathOfPage(ba, 'crocodial-assigned') === 'crocodial/assigned-clients', 'the new tabs have addresses');

// Sales performance stage 5: everybody who is evaluated finds their own score under Me
for (const [name, m] of [['Business Associate', ba], ['Sales Executive', se], ['Sales Executive who held a hand-over', seHeld]] as const) {
  check(m.groups.find(g => g.label === 'Me')?.workspaces[0].id === 'my-performance' && pathOfPage(m, 'my-performance') === 'my-performance' && pageFromPath(m, ['my-performance'], 'home') === 'my-performance',
    `${name}: My performance is in the menu and has an address`);
}

// old addresses
const segs = (s: string) => s.split('/');
check(pageFromPath(ba, segs('assigned-leads'), 'home') === 'tasks' && resolvePage(ba, 'assigned-leads', 'home') === 'tasks', 'old Assigned Leads address and links open Sales pipeline › My clients');
check(pageFromPath(ba, segs('demo-management'), 'home') === 'demos-to-schedule', 'old Demo Management lands on Demos › To schedule');
check(pageFromPath(ba, segs('demo-schedule'), 'home') === 'demos', 'old Demo Schedule lands on Appointo › Upcoming');
check(pageFromPath(ba, segs('tasks'), 'home') === 'tasks' && pathOfPage(ba, 'tasks') === 'pipeline' && pathOfPage(ba, 'leads') === 'pipeline/leads', 'Sales pipeline opens on My clients ("tasks"); Leads is its second tab');
check(pageFromPath(ba, segs('leads'), 'home') === 'leads', 'the old Leads address still opens Leads');
check(['field-visit-all-leads', 'field-visit-my-leads', 'field-visit-department-leads', 'field-visit-to-accounts', 'field-visit-returned'].every(s => pageFromPath(se, [s], 'home') === 'fv-overview'),
  'the old field-visit lead lists open Field visits › Overview');
check(pageFromPath(se, ['field-visit-add-lead'], 'home') === 'fv-add' && pageFromPath(se, ['add-lead'], 'home') === 'fv-add', 'Add lead keeps an address');
check(!allPages(ba).includes('scope') && ['scope-of-project', 'project-scope'].every(s => pageFromPath(ba, [s], 'home') === 'research') && resolvePage(ba, 'scope', 'home') === 'research',
  'a Business Associate has no Scope of Project: its old addresses open Business research');
check(pageFromPath(seHeld, ['scope-of-project'], 'home') === 'scope', 'one who held a hand-over keeps Project scope');
check(pageFromPath(se, ['delivery-queue'], 'home') === 'delivery' && pageFromPath(se, ['customer-onboarding'], 'home') === 'onboarding'
  && pageFromPath(ba, ['my-languages'], 'home') === 'demo-languages', 'other renamed addresses still open their page');
check(pageFromPath(se, ['demos', 'scheduled'], 'home') === 'appointments', 'a Sales Executive cannot reach the Business Associate\'s demo pages by address: /demos/... opens My appointments');
check(pathOfPage(ba, 'potential') === 'pipeline/potential-customers' && pathOfPage(se, 'fv-my-visits') === 'field-visits/my-visits', 'new addresses');
check(new Set(allPages(ba)).size === allPages(ba).length, 'no page twice');

console.log(`=== ${passed} SALES EXECUTIVE / BUSINESS ASSOCIATE MENU CHECKS PASSED ===`);
