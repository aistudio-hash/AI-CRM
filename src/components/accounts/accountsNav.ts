import type { NavWorkspace, RoleMenu } from '../layout/roleNav';

/** The pages of the Accounts dashboard (remembered in the browser, as before). */
export const ACCOUNTS_PAGES = ['overview', 'wallet-admin', 'income', 'confirmations', 'client-logins', 'business-verification', 'invoices', 'recharges', 'plans', 'part-payments',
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
const tab = (page: P, label: string, badge?: number) => ({ page, label, segment: '', ...(badge ? { badge } : {}) });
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
          tab('client-logins', 'Client logins'), tab('business-verification', 'Business verification', o.verification), tab('part-payments', 'Part payment', o.partPayments),
          tab('invoices', 'Invoices'), tab('recharges', 'Recharge verification', o.recharges), tab('plans', 'Monthly plans')] },
        { id: 'finance', badge: o.payouts || undefined, tabs: [tab('income', 'Income'), tab('department-income', 'Department income'), tab('income-attribution', 'Income by division'),
          tab('customer-revenue', 'Customer revenue'), tab('expenses', 'Expenses'), tab('payouts', 'Payout requests', o.payouts), tab('wallet-admin', 'Wallet credits')] },
        // Customers and GST (the accountant's desk) and the finance e-mails are their own sidebar entries, in this order after Finance
        // (20270422000100), so each opens its own page, not Finance's first tab
        ...(o.desk ? [one('customers', 'customers'), one('gst', 'gst')] : []),
        one('finance-email', 'finance-mails'),
        { id: 'reports', badge: o.reportsBadge || undefined, tabs: [tab('business-reports', 'Business reports'), tab('work-reports', 'Daily reports', o.reportsBadge)] }
      ] },
      { label: 'Help', workspaces: [{ ...one('notifications', 'notifications'), badge: o.notificationsUnread || undefined }, { ...one('chat', 'chat'), badge: o.chatUnread || undefined },
        one('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'payments' }, { workspace: 'finance' }, { workspace: 'reports' }, { workspace: 'notifications', label: 'Me' }],
    aliases: {}
  };
}
