/**
 * The Support menus (src/components/support-member/supportNav.ts; design Appendix A, pull request 1.4): the Support Team Member's and the
 * Support Team Lead's five phone tabs, every page of their old menus still reachable, old addresses landing on the new places, the new names.
 */
import { supportLeadMenu, supportMemberMenu } from '../../src/components/support-member/supportNav.js';
import { pageFromPath, pathOfPage, resolvePage, validateMenu } from '../../src/components/layout/roleNav.js';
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
check(JSON.stringify(ws(member, 'customers')?.tabs.map(t => t.label)) === JSON.stringify(['My clients', 'Add customer', 'Import', 'Documents', 'Calendar']), 'member Customers tabs');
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
console.log(`=== ${passed} SUPPORT MENU CHECKS PASSED ===`);
