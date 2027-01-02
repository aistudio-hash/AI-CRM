/**
 * The Super Admin's menu (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the owner). Exactly the
 * old menu's pages; phone tabs Home · Company · Reports · Automations · Help; Notifications first in Communication (Chat hides the tab row).
 */
import { superAdminMenu, SUPER_ADMIN_PAGES } from '../../src/components/superadmin/superAdminNav.js';
import { allPages, validateMenu, workspaceOfPage } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const m = superAdminMenu({ chatUnread: 3 });
validateMenu(m);
const pages = allPages(m);
check(JSON.stringify([...pages].sort()) === JSON.stringify([...SUPER_ADMIN_PAGES].sort()), 'exactly the old menu\'s pages', { missing: SUPER_ADMIN_PAGES.filter(p => !pages.includes(p)) });
const labels = m.mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
check(JSON.stringify(labels) === JSON.stringify(['Home', 'Company', 'Reports', 'Automations', 'Help']), 'phone tabs Home, Company, Reports, Automations, Help', labels);
const at = (p: (typeof SUPER_ADMIN_PAGES)[number]) => workspaceOfPage(m, p)?.id;
check(['departments', 'support-mapping', 'team', 'employee-transfer', 'wallet-admin', 'performance', 'top-performers'].every(p => at(p as any) === 'company'), 'Company: Departments, Support mapping, Team members, Employee transfer, Wallet, Performance, Rankings');
check(['income', 'incentives', 'quotations', 'packages', 'reports', 'report-performance'].every(p => at(p as any) === 'reports'), 'Money and reports: income, incentives, quotations, packages and prices, business reports, reports and performance');
check(at('design-invoices') === 'reports', 'Design Studio invoices: in Money and reports');
check(at('sales-performance') === 'reports' && at('sales-performance-settings') === 'automations', 'Sales performance: the scores in Money and reports, their settings in Automations');
check(at('demo-setup') === 'demos' && at('demo-performance') === 'demos', 'Demos: Setup, Performance');
check(['lead-whatsapp', 'lead-tags', 'crocodial', 'crocodial-activity', 'sales-automation'].every(p => at(p as any) === 'automations'), 'Automations: Lead WhatsApp, Lead tags, Crocodial, Crocodial activity, Sales API');
check(at('security') === 'governance' && at('dashboard-explorer') === 'governance', 'Governance: Audit logs, Dashboard explorer');
check(at('hr-ai-studio-reviews') === 'hr-ai-studio-reviews' && WORKSPACES['hr-ai-studio-reviews'].label === 'HR Reviews of AI Studio' && m.groups.find(g => g.label === 'AI Studio')!.workspaces.length === 2,
  'AI Studio: the workspace and HR Reviews of AI Studio');
const comm = workspaceOfPage(m, 'chat')!;
check(comm.id === 'communication' && comm.tabs[0].page === 'notifications' && comm.badge === 3, 'Communication opens on Notifications (Chat hides the tab row) and counts unread chat', comm);
console.log(`=== ${passed} SUPER ADMIN MENU CHECKS PASSED ===`);
