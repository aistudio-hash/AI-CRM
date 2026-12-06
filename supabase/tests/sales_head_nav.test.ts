/**
 * The Sales Department Head's / Sales Operations Head's side menu (src/components/sales-head/salesHeadNav.ts): it reads in sections like the other
 * dashboards, no entry of the old flat menu is lost or doubled, the Operations Head differs where it always did, Crocodial shows only when there
 * is something to show, and every entry opens a page that exists.
 */
import { salesHeadMenu, salesHeadNavGroups, type SalesHeadNavOptions } from '../../src/components/sales-head/salesHeadNav.js';
import { allPages, resolvePage, validateMenu } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';
import { PATHS } from '../../src/components/sales-head/salesHeadPaths.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const icon = (() => null) as never;
const base: SalesHeadNavOptions = {
  operationsHead: false, crocodialSelf: false, crocodialTeam: false, pendingUpdates: 0
};
const ids = (o: Partial<SalesHeadNavOptions>) => {
  const groups = salesHeadNavGroups({ ...base, ...o });
  return { groups, labels: groups.map(g => g.label), top: groups.flatMap(g => g.items.map(i => i.id)), all: groups.flatMap(g => g.items.flatMap(i => [i.id, ...(i.children ?? []).map(c => c.id)])) };
};

// the entries of the old flat menu (before the sections)
const OLD_TOP = ['overview', 'leads', 'sheet-upload', 'my-leads-group', 'field-visits-group', 'assign-task', 'tasks', 'work-updates', 'performance', 'telecaller-group', 'business-associate-group', 'top-performers',
  // My Income is part of the Wallet (in every dashboard's shell), so it is no longer a menu entry here
  'income', 'incentive-setup', 'reports', 'work-reports', 'telecaller-sheets', 'service-prices', 'lead-whatsapp', 'notices', 'team', 'raise-issue', 'chat', 'notifications',
  // Internship Reviews were here (docs/hr-dashboard-upgrade.md) until they became HR only (20270416000100)
  // the demo pipeline (20270316000100): BA products and capacity, demo lengths
  'demo-setup',
  // standard quotations (20270315000100): the department's quotations, the CEO's approvals
  'quotations',
  // demo performance and the language gap (20270318000100)
  'demo-performance'];
const sorted = (a: string[]) => [...a].sort();

// ---- pull request 1.3: the menu is one definition (salesHeadMenu) of workspaces with tabs and five phone tabs
const menuOf = (o: Partial<SalesHeadNavOptions>) => salesHeadMenu({ ...base, ...o });
const wsIds = (o: Partial<SalesHeadNavOptions>) => menuOf(o).groups.flatMap(g => g.workspaces.map(w => w.id));
const tabsOf = (o: Partial<SalesHeadNavOptions>, id: string) => menuOf(o).groups.flatMap(g => g.workspaces).find(w => w.id === id)?.tabs.map(t => t.page) ?? [];
const pagesOf = (o: Partial<SalesHeadNavOptions>) => allPages(menuOf(o)) as string[];
for (const o of [{}, { operationsHead: true }, { crocodialSelf: true }, { crocodialTeam: true }, { operationsHead: true, crocodialTeam: true, unifiedDepartments: true }]) validateMenu(menuOf(o));
check(true, 'every variant passes the model\'s checks (five phone tabs, no workspace or page twice)');

let m = ids({});
const dh = pagesOf({});
const PARENT_IDS = new Set(['leads', 'my-leads-group', 'field-visits-group', 'telecaller-group', 'business-associate-group']);
const OLD_PAGES = [...OLD_TOP.filter(id => !PARENT_IDS.has(id)), 'leads-list', 'leads-assign', 'my-leads', 'my-potential', 'my-onboarding', 'my-part-payments',
  'field-visit-leads', 'field-tracking', 'telecallers', 'telecaller-performance', 'business-associates'];
const lostDh = OLD_PAGES.filter(id => id !== 'overview' && resolvePage(menuOf({}), id, 'overview') === 'overview');
check(lostDh.length === 0, 'Department Head: no page of the old menu is lost', lostDh);
check(resolvePage(menuOf({}), 'leads-assign', 'overview') === 'sheet-upload', 'Lead Assign and Sheet Upload were one page: it is Lead assignment › Import leads');
check(JSON.stringify(wsIds({})) === JSON.stringify(['home', 'pipeline', 'lead-assignment', 'field-visits', 'demos', 'quotations', 'team-tasks', 'team', 'reports', 'sales-settings', 'chat', 'notifications', 'raise-issue']),
  'Department Head (not connected to Crocodial): the workspaces in order', wsIds({}));
const tabLabels = (o: Partial<SalesHeadNavOptions>) => menuOf(o).mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
check(JSON.stringify(tabLabels({ crocodialTeam: true })) === JSON.stringify(['Home', 'Leads', 'Assign', 'Crocodial', 'Team']), 'phone tabs: Home, Leads, Assign, Crocodial, Team', tabLabels({ crocodialTeam: true }));
check(JSON.stringify(tabLabels({})) === JSON.stringify(['Home', 'Leads', 'Assign', 'Tasks', 'Team']), 'without Crocodial the fourth phone tab is Team tasks', tabLabels({}));
check(dh.every(id => (Object.keys(PATHS) as string[]).includes(id)), 'every page of the menu is a page of the dashboard with its own address', dh.filter(id => !(Object.keys(PATHS) as string[]).includes(id)));
check(JSON.stringify(tabsOf({}, 'pipeline')) === JSON.stringify(['leads-list', 'my-leads', 'my-potential', 'my-onboarding', 'my-part-payments']), 'Sales pipeline: the department\'s leads, then the head\'s own steps');
check(JSON.stringify(tabsOf({}, 'team')) === JSON.stringify(['team', 'telecallers', 'telecaller-performance', 'business-associates', 'performance', 'top-performers']), 'Team: members, the role lists, performance, rankings (Internship Reviews are HR only)');
check(!dh.includes('employee-reviews' as any) && !pagesOf({ operationsHead: true }).includes('employee-reviews') && !('employee-reviews' in PATHS), 'no Internship Reviews entry or address for a Sales head / CEO (HR only, 20270416000100)');
check(tabsOf({}, 'lead-assignment').includes('field-visit-leads') && tabsOf({}, 'sales-settings').includes('lead-whatsapp') && !tabsOf({}, 'sales-settings').includes('lead-tags'), 'Department Head: field leads waiting and Welcome WhatsApp, no Lead tags');

// the CEO
check(JSON.stringify(tabsOf({ operationsHead: true }, 'home').slice(0, 2)) === JSON.stringify(['operations', 'overview']), 'CEO: Home opens on the Operations Dashboard, then the Overview');
check(tabsOf({ operationsHead: true, unifiedDepartments: true }, 'home').includes('unified-supervision') && !tabsOf({ operationsHead: true }, 'home').includes('unified-supervision'), 'CEO supervising a unified department: International & Reseller');
check(tabsOf({ operationsHead: true }, 'lead-assignment').includes('field-visit-leads') && !tabsOf({ operationsHead: true }, 'sales-settings').includes('lead-whatsapp')
  && tabsOf({ operationsHead: true }, 'sales-settings').includes('lead-tags'), 'CEO: field leads waiting (project 2), no Welcome WhatsApp; Lead tags');

// Crocodial: only when there is something to show; a CEO always has the Integration
check(!wsIds({}).includes('crocodial'), 'no Crocodial when there is nothing to show');
check(JSON.stringify(tabsOf({ crocodialSelf: true }, 'crocodial')) === JSON.stringify(['crocodial-me', 'crocodial-leads']), 'a connected head: My calls, My leads');
check(JSON.stringify(tabsOf({ crocodialTeam: true }, 'crocodial')) === JSON.stringify(['crocodial']), 'a head overseeing connected people: their department\'s activity');
check(JSON.stringify(tabsOf({ operationsHead: true }, 'crocodial')) === JSON.stringify(['crocodial-setup']), 'a CEO sees the Integration before anything is connected');
check(JSON.stringify(tabsOf({ operationsHead: true, crocodialTeam: true }, 'crocodial')) === JSON.stringify(['crocodial', 'crocodial-setup']), 'next to their Crocodial Overview');
{
  const label = (o: Partial<SalesHeadNavOptions>) => menuOf(o).groups.flatMap(g => g.workspaces).find(w => w.id === 'crocodial')?.tabs.find(t => t.page === 'crocodial')?.label;
  check(label({ crocodialTeam: true, operationsHead: true }) === 'Overview' && label({ crocodialTeam: true }) === 'Department activity', 'the CEO\'s tab is the Overview of their Sales departments, a Department Head\'s their department\'s activity');
}

// badges
m = ids({ pendingUpdates: 3, reportsBadge: 2, chatUnread: 5 });
const item = (id: string) => m.groups.flatMap(g => g.items).find(i => i.id === id)!;
check(item('team-tasks').badge === 3 && item('reports').badge === 2 && item('chat').badge === 5, 'the badges (work updates, reports, chat) are on their workspaces');
check(menuOf({ pendingUpdates: 3 }).groups.flatMap(g => g.workspaces).find(w => w.id === 'team-tasks')?.tabs.find(t => t.page === 'work-updates') !== undefined, 'Work updates is a tab of Team tasks');

console.log(`=== ${passed} SALES HEAD MENU CHECKS PASSED ===`);
