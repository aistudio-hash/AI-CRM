/**
 * The Accounts staff menu (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the owner): Payments,
 * Finance, Reports; phone tabs Home · Payments · Finance · Reports · Me. Every page of the old menu is still there, nothing is added; the
 * accountant's desk pages (GST, Customers) only for the people the database gives the desk; the waiting counts on their tabs.
 */
import { accountsMenu } from '../../src/components/accounts/accountsNav.js';
import { allPages, pageFromPath, pathOfPage, validateMenu, workspaceOfPage } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const OLD = (desk: boolean) => ['overview', 'salary', 'confirmations', 'client-logins', 'business-verification', 'part-payments', 'invoices', 'recharges', 'plans', 'income',
  'department-income', 'income-attribution', 'customer-revenue', 'finance-mails', 'expenses', ...(desk ? ['gst', 'customers'] : []), 'payouts', 'wallet-admin', 'business-reports',
  'work-reports', 'raise-issue', 'chat', 'notifications'];
const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
for (const desk of [true, false]) {
  const m = accountsMenu({ desk, confirmations: 3, verification: 2, partPayments: 1, recharges: 4, payouts: 5, reportsBadge: 1, chatUnread: 2, notificationsUnread: 6 });
  validateMenu(m);
  const pages = allPages(m);
  check(same(pages, OLD(desk)), `${desk ? 'with' : 'without'} the accountant's desk: exactly the old menu's pages`, { missing: OLD(desk).filter(p => !pages.includes(p as any)), extra: pages.filter(p => !OLD(desk).includes(p)) });
  check(new Set(pages).size === pages.length, `${desk ? 'with' : 'without'} the desk: no page twice`);
  const labels = m.mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
  check(JSON.stringify(labels) === JSON.stringify(['Home', 'Payments', 'Finance', 'Reports', 'Me']), 'phone tabs: Home, Payments, Finance, Reports, Me', labels);
  const pay = workspaceOfPage(m, 'confirmations')!;
  check(pay.id === 'payments' && pay.badge === 3 + 2 + 1 + 4 && pay.tabs.find(t => t.page === 'recharges')?.badge === 4 && pay.tabs.find(t => t.page === 'confirmations')?.badge === 3,
    'Payments counts what waits, on each tab and in total', pay);
  check(workspaceOfPage(m, 'payouts')?.id === 'finance' && workspaceOfPage(m, 'payouts')?.tabs.find(t => t.page === 'payouts')?.badge === 5, 'payout requests waiting are counted under Finance');
  check(workspaceOfPage(m, 'finance-mails')?.id === 'finance-email' && workspaceOfPage(m, 'finance-mails')?.tabs.length === 1, 'Finance Email is its own sidebar entry that opens the finance e-mails');
  check(desk ? workspaceOfPage(m, 'gst')?.id === 'gst' && workspaceOfPage(m, 'gst')?.tabs.length === 1 : workspaceOfPage(m, 'gst') === undefined, desk ? 'GST is its own sidebar entry for the desk' : 'no GST entry without the desk');
  check(desk ? workspaceOfPage(m, 'customers')?.id === 'customers' && workspaceOfPage(m, 'customers')?.tabs.length === 1 : workspaceOfPage(m, 'customers') === undefined,
    desk ? 'Customers is its own sidebar entry for the desk' : 'no Customers entry without the desk');
  const order = m.groups[0].workspaces.map(w => w.id);
  const want = ['home', 'payments', 'finance', 'salary', 'finance-email', 'reports', ...(desk ? ['customers', 'gst'] : [])];
  check(JSON.stringify(order) === JSON.stringify(want), `sidebar order: ${want.join(', ')}`, order);
  check(!workspaceOfPage(m, 'expenses')?.tabs.some(t => t.page === 'customers'), 'Customers is no longer a Finance tab');
  check(workspaceOfPage(m, 'business-reports')?.id === 'reports' && workspaceOfPage(m, 'work-reports')?.id === 'reports', 'Reports: Business reports and Daily reports');
}
{
  const m = accountsMenu({ desk: true });
  const fin = m.groups[0].workspaces.find(w => w.id === 'finance')!;
  check(JSON.stringify(fin.tabs.map(t => t.label)) === JSON.stringify(['Income', 'Department Income', 'Income by Division', 'Customer Revenue', 'Expenses', 'Payout Requests', 'Wallet Credits']),
    'Finance sub-menu: the seven items in the required order', fin.tabs.map(t => t.label));
  const paths = allPages(m).map(p => pathOfPage(m, p));
  check(new Set(paths).size === paths.length, 'every page has its own address', paths);
  for (const p of allPages(m)) check(pageFromPath(m, pathOfPage(m, p).split('/').filter(Boolean), 'overview') === p, `address of ${p} opens ${p}`);
  check(pathOfPage(m, 'department-income') === 'finance/department-income' && pathOfPage(m, 'gst') === 'gst' && pathOfPage(m, 'customers') === 'customers', 'Finance pages sit under /finance; GST and Customers have their own addresses');
}
console.log(`=== ${passed} ACCOUNTS MENU CHECKS PASSED ===`);
