/**
 * The Department Head dashboard's other menus (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by
 * the owner): the Accounts Department Head, a head with no side (or a Sales side reaching this dashboard), and the CEOs. Each variant keeps
 * EXACTLY the pages its old menu had (computed below with the old menu's rules), now grouped in workspaces, with the proposal's phone tabs.
 */
import { departmentHeadMenu, withDesignInvoices } from '../../src/components/tasks/head/headNav.js';
import { allPages, validateMenu, workspaceOfPage } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
type V = { accounts: boolean; supportSide: boolean; ceo: boolean };
/** The old DepartmentHeadDashboard menu's pages for a variant (its rules, copied from before project 4). */
function oldPages(v: V): string[] {
  const work = ['assign', 'work-updates', 'reports', 'work-reports', 'performance', 'top-performers', 'daily', 'activity'];
  if (v.accounts) { work.unshift('payments'); work.push('plans'); } else {
    work.push('income');
    if (v.supportSide || v.ceo) work.push('incentive-setup');
    if (!v.supportSide) work.push('telecaller-sheets', 'service-prices');
  }
  return ['overview', ...(v.ceo ? ['operations', 'demo-performance'] : []), ...work,
    'clients', ...(!v.accounts ? ['leads'] : []), 'customers', ...(!v.accounts ? ['invoices'] : []), ...(!v.accounts && (!v.supportSide || v.ceo) ? ['quotations'] : []),
    ...(v.supportSide && !v.accounts ? ['recharges'] : []), 'import', 'support', 'notices',
    'team-attendance', 'employee-reviews', 'team', 'raise-issue', 'chat', 'notifications'];
}
const labels = (m: ReturnType<typeof departmentHeadMenu>) => m.mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

const VARIANTS: [string, V, string[]][] = [
  ['Accounts Department Head', { accounts: true, supportSide: false, ceo: false }, ['Home', 'Payments', 'Customers', 'Tasks', 'Team']],
  ['head with no side', { accounts: false, supportSide: false, ceo: false }, ['Home', 'Customers', 'Tasks', 'Team', 'Reports']],
  ['Sales / general CEO', { accounts: false, supportSide: false, ceo: true }, ['Home', 'Customers', 'Tasks', 'Team', 'Reports']],
  ['Support CEO', { accounts: false, supportSide: true, ceo: true }, ['Home', 'Customers', 'Tasks', 'Team', 'Reports']]
];
for (const [name, v, tabs] of VARIANTS) {
  const m = departmentHeadMenu({ ...v, handoversWaiting: 2, pendingUpdates: 1 });
  validateMenu(m);
  check(JSON.stringify(labels(m)) === JSON.stringify(tabs), `${name}: phone tabs ${tabs.join(', ')}`, labels(m));
  const pages = allPages(m);
  check(new Set(pages).size === pages.length, `${name}: no page twice`);
  check(same(pages, oldPages(v)), `${name}: exactly the pages of the old menu, nothing lost, nothing added`, { missing: oldPages(v).filter(p => !pages.includes(p as any)), extra: pages.filter(p => !oldPages(v).includes(p)) });
  check(workspaceOfPage(m, 'clients')?.badge === 2 && workspaceOfPage(m, 'assign')?.badge === 1, `${name}: hand-overs waiting and work updates are counted on their workspaces`);
}
const acc = departmentHeadMenu({ accounts: true, supportSide: false, ceo: false });
check(workspaceOfPage(acc, 'payments')?.id === workspaceOfPage(acc, 'plans')?.id && workspaceOfPage(acc, 'payments')?.tabs[0].page === 'payments', 'Accounts: Payments holds Confirmations, then Monthly plans');
check(workspaceOfPage(acc, 'support')?.id === 'customers', 'Accounts: the Support desk is under Customers (as proposed)');
const ceo = departmentHeadMenu({ accounts: false, supportSide: false, ceo: true });
check(workspaceOfPage(ceo, 'operations')?.id === 'home' && workspaceOfPage(ceo, 'telecaller-sheets')?.id === 'sales-settings' && workspaceOfPage(ceo, 'quotations')?.id === 'customers',
  'CEO: Operations under Home, Telecaller sheets and Service prices under Sales settings, Quotations under Customers');
const plain = departmentHeadMenu({ accounts: false, supportSide: false, ceo: false }), design = withDesignInvoices(plain);
validateMenu(design);
check(WORKSPACES['design-invoices'].label === 'Upload Invoice' && workspaceOfPage(design, 'design-invoices')?.id === 'design-invoices' && !workspaceOfPage(plain, 'design-invoices')
  && same(allPages(design), [...allPages(plain), 'design-invoices']), 'Amuwa Design Studio head: Upload Invoice is its own entry; nothing else changes, and no other head has it');
console.log(`=== ${passed} DEPARTMENT HEAD MENU CHECKS PASSED ===`);
