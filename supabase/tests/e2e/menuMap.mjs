// The new role menus (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md, pull requests 1.1–1.5, and the approved
// docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, project 4): a page is now a TAB of a WORKSPACE. The e2e scripts were
// written against the old single-entry menus; this map turns an old menu entry into [workspace, tab] for the dashboard the page is on, so a
// script keeps naming the page it means. A tab left out means the workspace's first tab. An entry not in the map is clicked as it is.
//
//   import { openPage } from './menuMap.mjs';
//   await openPage(page, 'Team Members & Access');
export const MENU_MAP = [
  // Sales Executive / Business Associate (1.1)
  [/\/business-associate\/dashboard\//, {
    'Dashboard': ['Home'], 'Lead Pipeline': ['Sales pipeline', 'My clients'], 'Assigned Leads': ['Sales pipeline', 'My clients'], 'Demo Management': ['Appointo', 'To schedule'],
    'Demo Schedule': ['Appointo', 'Upcoming'], 'Quotation': ['Quotations', 'Mine'], 'Scope of Project': ['Project scope'], 'My Customers': ['Customers'],
    'Tasks & Follow-ups': ['Customer follow-ups'], 'Delivery Queue': ['Service delivery'], 'Notification Center': ['Notifications'], 'My Languages': ['Demo languages'],
    'Leads': ['Sales pipeline', 'Leads'], 'My Leads': ['Sales pipeline', 'Leads'], 'Potential': ['Sales pipeline', 'Potential customers'], 'Customer onboarding': ['Sales pipeline', 'Onboarding'],
    'Part payments': ['Sales pipeline', 'Payment status'], 'Field Visit': ['Field visits'], 'Field Visit Overview': ['Field visits'],
    'My Field Visits': ['Field visits', 'My visits'], 'Visit History': ['Field visits', 'History'], 'Department Head Assigned Leads': ['Field visits', 'Assigned'],
    'My Tasks': ['My tasks'], 'Daily Reports': ['Daily reports'], 'Raise an Issue': ['Raise an issue']
  }],
  // Telecaller (1.2)
  [/\/telecaller\/dashboard\//, {
    'Leads': ['My leads'], 'Tasks': ['Calling lists'], 'My Demos': ['Appointo'], 'My Call Performance': ['My performance', 'My calls'], 'Daily Reports': ['Daily reports'],
    'Notification Center': ['Notifications'], 'Raise an Issue': ['Raise an issue'], 'Field Visit': ['Field visits'], 'Field Visit Overview': ['Field visits'],
    'My Field Visits': ['Field visits', 'My visits'], 'Visit History': ['Field visits', 'History'], 'Department Head Assigned Leads': ['Field visits', 'Assigned']
  }],
  // Sales Department Head and CEO (1.3)
  [/\/sales-head\/dashboard\//, {
    'Overview': ['Home'], 'Leads': ['Sales pipeline'], 'Lead List': ['Sales pipeline'], 'Lead Assign': ['Lead assignment'], 'Sheet Upload': ['Lead assignment'],
    'Telecaller Sheets': ['Lead assignment', 'Calling lists'], 'Pending Assignment': ['Lead assignment', 'Field leads waiting'], 'Active Field Visits': ['Field visits'],
    'Assign Task': ['Team tasks'], 'Daily Tasks': ['Team tasks', 'Daily tasks'], 'Work Updates': ['Team tasks', 'Work updates'],
    'Team Members & Access': ['Team'], 'Telecaller List': ['Team', 'Telecallers'], 'Telecaller Performance': ['Team', 'Telecaller performance'],
    'Business Associate List': ['Team', 'Business Associates'], 'Performance Management': ['Team', 'Team performance'], 'Top Performers': ['Team', 'Rankings'],
    'Internship Reviews': ['Team', 'Internship reviews'], 'Top Performers & Rankings': ['Team', 'Rankings'], 'Sales Reports': ['Reports and income'], 'Daily Reports': ['Reports and income', 'Daily reports'],
    'Department Income': ['Reports and income', 'Department income'], 'Incentive setup': ['Reports and income', 'Incentive setup'],
    'Demo performance': ['Appointo'], 'Demo setup': ['Appointo', 'Setup'], 'Service Prices': ['Sales settings', 'Service prices'], 'Client Notices': ['Sales settings', 'Client notices'],
    'Lead tags': ['Sales settings', 'Lead tags'], 'Lead Welcome WhatsApp': ['Sales settings', 'Welcome WhatsApp'], 'Notification Center': ['Notifications'],
    'Raise an Issue': ['Raise an issue'], 'Operations Dashboard': ['Home']
  }],
  // Team Lead (Sales: 1.3; other teams keep their menu)
  [/\/team-lead\/dashboard\//, {
    'Team Customers': ['Team customers'], 'Assign Task': ['Team tasks'], 'Team Members & Access': ['Team'], 'Performance Management': ['Team', 'Team performance'],
    'Telecaller Performance': ['Team', 'Telecaller performance'], 'Incentive setup': ['Team', 'Incentive setup'], 'Daily Reports': ['Daily reports'],
    'Notification Center': ['Notifications'], 'Raise an Issue': ['Raise an issue'], 'Field Visits': ['Field visits'], 'Overview': ['Home'],
    'My Leads': ['Sales pipeline'], 'Leads': ['Sales pipeline'], 'Quotations': ['Quotations'], 'Demo performance': ['Appointo']
  }],
  // Support Team Member and Team Lead (1.4)
  [/\/support-member\/dashboard\//, {
    'Dashboard - Existing Customers': ['Home'], 'My Clients': ['Customers'], 'Add Customer': ['Customers', 'Add customer'], 'Import Customers': ['Customers', 'Import'],
    'Client documents': ['Customers', 'Documents'], 'Client calendar': ['Customers', 'Calendar & campaigns'], 'Tickets': ['Support desk'], 'Delivery Queue': ['Support desk', 'Service delivery'],
    'Invoices': ['Billing and renewals'], 'Recharges': ['Billing and renewals', 'Recharges'], 'My Leads': ['Sales leads'], 'My Assigned Tasks': ['My tasks'],
    'Daily Reports': ['Daily reports'], 'Notification Center': ['Notifications'], 'Raise an Issue': ['Raise an issue']
  }],
  // Technical Consultant and Meta Verifier (4.4)
  [/\/(technical-support|meta-verifier)(\/|$)/, {
    'Customers': ['Customers'], 'Add-ons Services': ['Customers', 'Add-ons'], 'Follow-ups': ['Customers', 'Follow-ups'],
    'Onboarding Customers': ['Customers', 'Onboarding'], 'Verification Customers': ['Customers', 'Verification'],
    'Client documents': ['Client portal'], 'Client calendar': ['Client portal', 'Calendar & campaigns'], 'Notification Center': ['Notifications'],
    'Raise an Issue': ['Raise an issue']
  }],
  [/\/support-lead\/dashboard\//, {
    'Dashboard': ['Home'], 'Customers': ['Customers'], 'Client Hand-overs': ['Customers', 'Client handover'], 'Import Customers': ['Customers', 'Import'],
    'Team Leads': ['Customers', "Team's sales leads"], 'Client documents': ['Customers', 'Documents'], 'Client calendar': ['Customers', 'Calendar & campaigns'],
    'Tickets': ['Support desk'], 'Delivery Queue': ['Support desk', 'Service delivery'], 'Invoices': ['Billing and renewals'], 'Recharges': ['Billing and renewals', 'Recharges'],
    'Assign Task': ['Team tasks'], 'Team Members & Access': ['Team'], 'Performance Management': ['Team', 'Team performance'], 'Daily Reports': ['Daily reports'],
    'Notification Center': ['Notifications'], 'Raise an Issue': ['Raise an issue']
  }]
];

/** The Department Head dashboard has no address of its own: its map depends on the variant, so scripts pass it (project 4.2). */
export const DEPARTMENT_HEAD_MENU = {
  'Overview': ['Home'], 'Operations Dashboard': ['Home', 'Operations'], 'Demo performance': ['Reports and income', 'Demo performance'],
  'Assign Task': ['Team tasks'], 'Work Updates': ['Team tasks', 'Work updates'], 'Task Reports': ['Team tasks', 'Task reports'], 'Daily Tasks': ['Team tasks', 'Daily tasks'],
  'Team Activity': ['Team tasks', 'Team activity'], 'Performance Management': ['Team', 'Team performance'], 'Top Performers & Rankings': ['Team', 'Rankings'],
  'Team Attendance': ['Team', 'Team attendance'], 'Internship Reviews': ['Team', 'Internship reviews'], 'Team Members & Access': ['Team'],
  'Client Hand-overs': ['Customers', 'Client handover'], 'Leads': ['Customers', 'Leads'], 'Customers': ['Customers'], 'Import Customers': ['Customers', 'Import'],
  'Client Notices': ['Customers', 'Client notices'], 'Quotations': ['Customers', 'Quotations'], 'Support Desk': ['Support desk'], 'Invoices': ['Billing and renewals'],
  'Recharges': ['Billing and renewals', 'Recharges'], 'Department Income': ['Reports and income', 'Department income'], 'Incentive setup': ['Reports and income', 'Incentive setup'],
  'Telecaller Sheets': ['Sales settings', 'Telecaller sheets'], 'Service Prices': ['Sales settings', 'Service prices'], 'Notification Center': ['Notifications'],
  'Raise an Issue': ['Raise an issue'], 'Payment confirmations': ['Payments'], 'Monthly Plans': ['Payments', 'Monthly plans']
};
/** The Super Admin (4.5) and the Accounts staff (4.3): their dashboards have no address of their own either. */
export const SUPER_ADMIN_MENU = {
  'Departments': ['Company'], 'Team Members': ['Company', 'Team members'], 'Wallet': ['Company', 'Wallet'], 'Performance Management': ['Company', 'Performance'],
  'Top Performers & Rankings': ['Company', 'Rankings'], 'Department Income': ['Money and reports'], 'Incentive Section': ['Money and reports', 'Incentives'],
  'Quotations': ['Money and reports', 'Quotations'], 'Business Reports': ['Money and reports', 'Business reports'], 'Reports & Performance': ['Money and reports', 'Reports and performance'],
  'Demo setup': ['Appointo'], 'Demo performance': ['Appointo', 'Performance'], 'Lead Welcome WhatsApp': ['Automations'], 'Lead tags': ['Automations', 'Lead tags'],
  'Crocodial Integration': ['Automations', 'Crocodial'], 'Crocodial Activity': ['Automations', 'Crocodial activity'], 'Security & Audit Logs': ['Governance'],
  'Dashboard Explorer': ['Governance', 'Dashboard explorer'], 'Notification Center': ['Communication'], 'Chat': ['Communication', 'Chat'],
  'Notification Health': ['Communication', 'Notification health'], 'Email Management': ['Communication', 'E-mail'], 'Overview': ['Home']
};
export const ACCOUNTS_MENU = {
  'Account Overview': ['Home'], 'Confirmation': ['Payments'], 'Client Logins': ['Payments', 'Client logins'], 'Business Verification': ['Payments', 'Business verification'],
  'Part Payment': ['Payments', 'Part payment'], 'Invoices': ['Payments', 'Invoices'], 'Recharge verification': ['Payments', 'Recharge verification'], 'Monthly Plans': ['Payments', 'Monthly plans'],
  'Income': ['Finance'], 'Department Income': ['Finance', 'Department income'], 'Income by Division': ['Finance', 'Income by division'], 'Customer-wise Revenue': ['Finance', 'Customer revenue'],
  'Finance e-mails': ['Finance', 'Finance e-mails'], 'Expenses': ['Finance', 'Expenses'], 'GST': ['Finance', 'GST'], 'Customers': ['Finance', 'Customers'],
  'Payout requests': ['Finance', 'Payout requests'], 'Wallet credits & report': ['Finance', 'Wallet credits'], 'Business Reports': ['Reports'], 'Daily Reports': ['Reports', 'Daily reports'],
  'Notification Center': ['Notifications']
};

// the side menu only (the phone tab bar is a second navigation, hidden on a desktop)
// the side menu's buttons: a <nav> in the shared shell, an <aside> in the HR dashboard's own Sidebar.tsx; never the phone tab bar
const SIDE_MENU = ':is(nav:not([aria-label="Quick navigation"]), aside) button';
const navItem = (p, label) => p.locator(SIDE_MENU).filter({ has: p.locator('span', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first();

/** Open the page an old menu entry named. `map` overrides the address-based choice. Without either (the Department Head, Super Admin
 *  and Accounts dashboards have no address of their own), an entry not on screen is looked up in their maps: the first whose workspace
 *  is in the menu wins. */
export async function openPage(p, label, map) {
  // the menu must be there before it is read (count() does not wait)
  await p.locator(SIDE_MENU).first().waitFor({ state: 'attached', timeout: 25000 });
  if ((p.viewportSize()?.width ?? 1440) < 1024) { await p.getByRole('button', { name: 'Toggle menu' }).click(); await new Promise(r => setTimeout(r, 350)); }
  let hit = (map ?? MENU_MAP.find(([re]) => re.test(p.url()))?.[1])?.[label];
  if (!hit && !map && !(await navItem(p, label).count())) {
    for (const m of [DEPARTMENT_HEAD_MENU, SUPER_ADMIN_MENU, ACCOUNTS_MENU]) {
      if (m[label] && await navItem(p, m[label][0]).count()) { hit = m[label]; break; }
    }
  }
  if (!hit) return navItem(p, label).click();
  const [workspace, tab] = hit;
  await navItem(p, workspace).click();
  // a tab's name may end with its count ("Onboarding 2")
  const esc = tab?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (tab) await p.getByRole('tablist', { name: `${workspace} sections` }).getByRole('tab', { name: new RegExp(`^${esc}\\s*(\\d+)?$`) }).click();
}

/** Daily reports: its own side-menu entry ("Daily Reports" or "Daily reports"), or the Daily reports tab of "Reports and income" (the Sales
 *  Department Head, and the Department Heads since 4.2). The side menu only: the phone tab bar is a second navigation. */
export async function openDailyReports(p) {
  const side = p.locator(SIDE_MENU);
  await side.first().waitFor({ state: 'attached', timeout: 25000 });
  const entry = side.filter({ hasText: /^\s*(Daily )?Reports?(\s*\d+)?\s*$/i }).first();
  if (await entry.count()) return entry.click();
  await side.filter({ hasText: /^\s*Reports and income(\s*\d+)?\s*$/ }).first().click();
  await p.getByRole('tablist', { name: 'Reports and income sections' }).getByRole('tab', { name: /^Daily reports/ }).click();
}
