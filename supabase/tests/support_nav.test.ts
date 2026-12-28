/**
 * The Support menus (src/components/support-member/supportNav.ts; design Appendix A, pull request 1.4): the Support Team Member's and the
 * Support Team Lead's five phone tabs, every page of their old menus still reachable, old addresses landing on the new places, the new names.
 */
import { supportHeadMenu, supportLeadMenu, supportMemberMenu } from '../../src/components/support-member/supportNav.js';
import { allPages, pageFromPath, pathOfPage, resolvePage, validateMenu, workspaceOfPage } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const member = supportMemberMenu();
const lead = supportLeadMenu();
validateMenu(member); validateMenu(lead);
check(true, 'both menus pass the model\'s checks');
const labels = (m: typeof member) => m.mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
check(JSON.stringify(labels(member)) === JSON.stringify(['Home', 'Customers', 'Tickets', 'Crocodial', 'Tasks']), 'member phone tabs: Home, Customers, Tickets, Crocodial, Tasks', labels(member));
check(JSON.stringify(labels(lead)) === JSON.stringify(['Home', 'Customers', 'Support', 'Crocodial', 'Team']), 'Team Lead phone tabs: Home, Customers, Support, Crocodial, Team', labels(lead));

const OLD_MEMBER = ['customers', 'my-clients', 'tasks', 'work-reports', 'add-customer', 'import', 'leads', 'potential', 'onboarding', 'part-payments', 'delivery',
  'client-documents', 'client-calendar', 'tickets', 'invoices', 'recharges', 'raise-issue', 'chat', 'notifications'];
const lostM = OLD_MEMBER.filter(id => id !== 'customers' && resolvePage(member, id, 'customers') === 'customers');
check(lostM.length === 0, 'member: every page of the old menu is still reachable', lostM);
const OLD_LEAD = ['dashboard', 'tasks', 'performance', 'work-reports', 'tickets', 'delivery', 'invoices', 'recharges', 'customers', 'handovers', 'import', 'leads',
  'client-documents', 'client-calendar', 'team', 'raise-issue', 'chat', 'notifications'];
const lostL = OLD_LEAD.filter(id => id !== 'dashboard' && resolvePage(lead, id, 'dashboard') === 'dashboard');
check(lostL.length === 0, 'Team Lead: every page of the old menu is still reachable', lostL);

const ws = (m: typeof member, id: string) => m.groups.flatMap(g => g.workspaces).find(w => w.id === id);
check(JSON.stringify(ws(member, 'customers')?.tabs.map(t => t.label)) === JSON.stringify(['Clients in onboarding', 'Add customer', 'Import', 'Documents', 'Calendar & campaigns']), 'member Customers tabs');
check(JSON.stringify(ws(member, 'support-desk')?.tabs.map(t => t.label)) === JSON.stringify(['Tickets', 'Service delivery']), 'Support desk: Tickets, Service delivery');
check(JSON.stringify(ws(member, 'billing')?.tabs.map(t => t.label)) === JSON.stringify(['Invoices', 'Recharges']), 'Billing and renewals: Invoices, Recharges');
check(ws(member, 'pipeline')?.label === 'Sales leads' && ws(member, 'pipeline')?.tabs.map(t => t.label).join() === 'My leads,Potential customers,Onboarding,Payment status', 'Sales leads: the member\'s own pipeline');
check(ws(member, 'my-tasks')?.tabs[0].page === 'tasks', 'My Assigned Tasks is My tasks');
check(ws(lead, 'customers')?.tabs.some(t => t.page === 'leads' && t.label === 'Team\'s sales leads'), '"Team Leads" (the team\'s leads) is now "Team\'s sales leads"');
check(!!ws(lead, 'client-handover') || ws(lead, 'customers')?.tabs.some(t => t.page === 'handovers' && t.label === 'Client handover'), 'Client Hand-overs is "Client handover"');

// old addresses
check(pageFromPath(member, ['tickets'], 'customers') === 'tickets' && pathOfPage(member, 'tickets') === 'support-desk', 'member: the old Tickets address opens Support desk');
check(pageFromPath(member, ['my-clients'], 'customers') === 'my-clients', 'member: My Clients keeps working');
check(pageFromPath(member, ['delivery'], 'customers') === 'delivery' && pathOfPage(member, 'delivery') === 'support-desk/service-delivery', 'member: Delivery Queue is Support desk › Service delivery');
// ---- the Support Department Head (project 4: DepartmentHeadDashboard, Support side; design Appendix A "Support Team Lead and Support Department Head")
{
  const head = supportHeadMenu({ crocodialTeam: true, handoversWaiting: 2, pendingUpdates: 3, reportsBadge: 1, chatUnread: 4 });
  validateMenu(head);
  check(JSON.stringify(labels(head as any)) === JSON.stringify(['Home', 'Customers', 'Support', 'Crocodial', 'Team']), 'Support Department Head phone tabs: Home, Customers, Support, Crocodial, Team', labels(head as any));
  const noCroc = supportHeadMenu({ crocodialTeam: false });
  validateMenu(noCroc);
  check(JSON.stringify(labels(noCroc as any)) === JSON.stringify(['Home', 'Customers', 'Support', 'Tasks', 'Team']) && !allPages(noCroc).includes('crocodial'),
    'without Crocodial in the department: no Crocodial, Tasks instead', labels(noCroc as any));
  // every page the Support Department Head had on the old menu is still there, once
  const OLD_HEAD = ['overview', 'assign', 'work-updates', 'reports', 'work-reports', 'performance', 'top-performers', 'daily', 'activity', 'income', 'incentive-setup',
    'clients', 'leads', 'customers', 'invoices', 'recharges', 'import', 'support', 'notices', 'team-attendance', 'employee-reviews', 'team', 'raise-issue', 'chat', 'notifications'];
  const pages = allPages(head);
  const lost = OLD_HEAD.filter(id => !pages.includes(id as any));
  check(lost.length === 0, 'Support Department Head: every page of the old menu is still in the new one', lost);
  check(new Set(pages).size === pages.length, 'Support Department Head: no page twice');
  const SALES_ONLY = ['telecaller-sheets', 'service-prices', 'quotations', 'payments', 'plans', 'operations', 'demo-performance'];
  check(!SALES_ONLY.some(id => pages.includes(id as any)), 'no Sales, Accounts or CEO pages in the Support Department Head menu');
  check(workspaceOfPage(head, 'clients')?.id === 'customers' && workspaceOfPage(head, 'support')?.id === 'support-desk' && workspaceOfPage(head, 'recharges')?.id === 'billing'
    && workspaceOfPage(head, 'daily')?.id === 'team-tasks' && workspaceOfPage(head, 'team-attendance')?.id === 'team' && workspaceOfPage(head, 'income')?.id === 'reports',
    'pages sit where the design puts them');
  check(workspaceOfPage(head, 'clients')?.badge === 2 && workspaceOfPage(head, 'assign')?.badge === 3, 'the hand-overs waiting and the work updates to review are counted on their workspaces');
}

console.log(`=== ${passed} SUPPORT MENU CHECKS PASSED ===`);
