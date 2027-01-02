import type { NavWorkspace, RoleMenu } from '../layout/roleNav';

/** The pages of the Accounts dashboard (remembered in the browser, as before). */
export const ACCOUNTS_PAGES = ['overview', 'salary', 'wallet-admin', 'income', 'confirmations', 'client-logins', 'business-verification', 'invoices', 'recharges', 'plans', 'part-payments',
  'department-income', 'income-attribution', 'customer-revenue', 'finance-mails', 'business-reports', 'expenses', 'gst', 'customers', 'payouts', 'chat', 'raise-issue', 'work-reports',
  'notifications'] as const;
export type AccountsPage = (typeof ACCOUNTS_PAGES)[number];

export interface AccountsMenuOptions {
  /** The authorised accountant's desk (GST, Customers): the database decides who has it. */
  desk: boolean;
  confirmations?: number;
  verification?: number;
  partPayments?: number;
  recharges?: number;
  payouts?: number;
  reportsBadge?: number;
  chatUnread?: number;
  notificationsUnread?: number;
}

type P = AccountsPage;
type W = NavWorkspace<P>;
// the first tab of a workspace has the workspace's own address; every other tab adds its page id, so each page has its own URL
const tab = (page: P, label: string, badge?: number, segment = '') => ({ page, label, segment, ...(badge ? { badge } : {}) });
const one = (id: W['id'], page: P): W => ({ id, tabs: [tab(page, '')] });
const sum = (...n: (number | undefined)[]) => n.reduce<number>((a, b) => a + (b || 0), 0) || undefined;

/**
 * The Accounts staff menu (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the owner): Payments,
 * Finance and Reports, each a workspace with tabs; phone tabs Home · Payments · Finance · Reports · Me (Me opens the person's notifications;
 * Chat and Raise an issue are in the menu). Customers, GST and Finance Email are sidebar entries of their own (20270421000100, 20270422000100). Exactly the pages of the old menu (accounts_nav.test.ts). Navigation only: the database decides.
 */
export function accountsMenu(o: AccountsMenuOptions): RoleMenu<P> {
  return {
    groups: [
      { workspaces: [
        one('home', 'overview'),
        { id: 'payments', badge: sum(o.confirmations, o.verification, o.partPayments, o.recharges), tabs: [tab('confirmations', 'Confirmation', o.confirmations),
          tab('client-logins', 'Client logins', undefined, 'client-logins'), tab('business-verification', 'Business verification', o.verification, 'business-verification'),
          tab('part-payments', 'Part payment', o.partPayments, 'part-payments'), tab('invoices', 'Invoices', undefined, 'invoices'), tab('recharges', 'Recharge verification', o.recharges, 'recharges'),
          tab('plans', 'Monthly plans', undefined, 'plans')] },
        { id: 'finance', badge: o.payouts || undefined, tabs: [tab('income', 'Income'), tab('department-income', 'Department Income', undefined, 'department-income'), tab('income-attribution', 'Income by Division', undefined, 'income-by-division'),
          tab('customer-revenue', 'Customer Revenue', undefined, 'customer-revenue'), tab('expenses', 'Expenses', undefined, 'expenses'), tab('payouts', 'Payout Requests', o.payouts, 'payout-requests'),
          tab('wallet-admin', 'Wallet Credits', undefined, 'wallet-credits')] },
        // (20270721000200) employee salaries and the month's payroll: its own sidebar entry
        one('salary', 'salary'),
        // Finance Email, Reports, then Customer and GST (the accountant's desk): each a primary sidebar entry of its own that opens its own page
        one('finance-email', 'finance-mails'),
        { id: 'reports', badge: o.reportsBadge || undefined, tabs: [tab('business-reports', 'Business reports'), tab('work-reports', 'Daily reports', o.reportsBadge, 'work-reports')] },
        ...(o.desk ? [{ ...one('customers', 'customers'), label: 'Customer' }, one('gst', 'gst')] : [])
      ] },
      { label: 'Help', workspaces: [{ ...one('notifications', 'notifications'), badge: o.notificationsUnread || undefined }, { ...one('chat', 'chat'), badge: o.chatUnread || undefined },
        one('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'payments' }, { workspace: 'finance' }, { workspace: 'reports' }, { workspace: 'notifications', label: 'Me' }],
    aliases: {}
  };
}
