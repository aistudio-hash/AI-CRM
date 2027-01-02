import type { NavWorkspace, RoleMenu } from '../../layout/roleNav';
import type { HeadPage } from './HeadOverview';

/**
 * The Department Head dashboard's other menus (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by
 * the owner): the Accounts Department Head, a head with no side, and the CEOs. Every variant keeps exactly the pages its old menu had,
 * grouped in workspaces with tabs (head_nav.test.ts compares them with the old rules). The Support Department Head has its own menu
 * (supportHeadMenu, support-member/supportNav.ts). Navigation only: the database decides what each head may see and do.
 *
 * Phone tabs: Accounts head Home · Payments · Customers · Tasks · Team; the others Home · Customers · Tasks · Team · Reports.
 */
export interface HeadMenuOptions {
  accounts: boolean;
  supportSide: boolean;
  ceo: boolean;
  handoversWaiting?: number;
  pendingUpdates?: number;
  reportsBadge?: number;
  chatUnread?: number;
}

type P = HeadPage;
type W = NavWorkspace<P>;
const tab = (page: P, label: string) => ({ page, label, segment: '' });
const one = (id: W['id'], page: P): W => ({ id, tabs: [tab(page, '')] });

export function departmentHeadMenu(o: HeadMenuOptions): RoleMenu<P> {
  const teamTasks: W = { id: 'team-tasks', badge: o.pendingUpdates || undefined, tabs: [tab('assign', 'Assign'), tab('work-updates', 'Work updates'),
    tab('reports', 'Task reports'), tab('daily', 'Daily tasks'), tab('activity', 'Team activity')] };
  const team: W = { id: 'team', tabs: [tab('team', 'Members and access'), tab('performance', 'Team performance'), tab('top-performers', 'Rankings'),
    tab('team-attendance', 'Team attendance'), tab('employee-reviews', 'Internship reviews')] };
  const help = { label: 'Help', workspaces: [{ ...one('chat', 'chat'), badge: o.chatUnread || undefined }, one('notifications', 'notifications'), one('raise-issue', 'raise-issue')] };

  if (o.accounts) {
    return {
      groups: [
        { workspaces: [
          one('home', 'overview'),
          { id: 'payments', tabs: [tab('payments', 'Confirmations'), tab('plans', 'Monthly plans')] },
          { id: 'customers', badge: o.handoversWaiting || undefined, tabs: [tab('customers', 'Customers'), tab('clients', 'Client handover'), tab('import', 'Import'),
            tab('support', 'Support desk'), tab('notices', 'Client notices')] }
        ] },
        { label: 'Team', workspaces: [teamTasks, team] },
        { label: 'Reports', workspaces: [{ ...one('daily-reports', 'work-reports'), badge: o.reportsBadge || undefined }] },
        help
      ],
      mobileTabs: [{ workspace: 'home' }, { workspace: 'payments' }, { workspace: 'customers' }, { workspace: 'team-tasks', label: 'Tasks' }, { workspace: 'team' }],
      aliases: {}
    };
  }

  const sales = !o.supportSide;
  return {
    groups: [
      { workspaces: [
        { id: 'home', tabs: [tab('overview', 'Overview'), ...(o.ceo ? [tab('operations', 'Operations')] : [])] },
        { id: 'customers', badge: o.handoversWaiting || undefined, tabs: [tab('customers', 'Customers'), tab('clients', 'Client handover'), tab('import', 'Import'),
          tab('leads', 'Leads'), ...(sales || o.ceo ? [tab('quotations', 'Quotations')] : []), tab('notices', 'Client notices')] },
        { id: 'support-desk', tabs: [tab('support', 'Support desk')] },
        { id: 'billing', tabs: [tab('invoices', 'Invoices'), ...(o.supportSide ? [tab('recharges', 'Recharges')] : [])] }
      ] },
      { label: 'Team', workspaces: [teamTasks, team] },
      { label: 'Reports', workspaces: [{ id: 'reports', label: 'Reports and income', badge: o.reportsBadge || undefined, tabs: [tab('work-reports', 'Daily reports'),
        tab('income', 'Department income'), ...(o.supportSide || o.ceo ? [tab('incentive-setup', 'Incentive setup')] : []),
        ...(o.ceo ? [tab('demo-performance', 'Demo performance')] : [])] }] },
      ...(sales ? [{ label: 'Settings', workspaces: [{ id: 'sales-settings' as const, tabs: [tab('telecaller-sheets', 'Telecaller sheets'), tab('service-prices', 'Service prices')] }] }] : []),
      help
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'customers' }, { workspace: 'team-tasks', label: 'Tasks' }, { workspace: 'team' }, { workspace: 'reports' }],
    aliases: {}
  };
}

/**
 * (20270722000100) Upload Invoice, for the Department Head of Amuwa Design Studio only: its own entry after the first section of whichever menu
 * that head has. The database refuses everybody else (private.dsw_is_head).
 */
export function withDesignInvoices(menu: RoleMenu<P>): RoleMenu<P> {
  const [first, ...rest] = menu.groups;
  return { ...menu, groups: [{ ...first, workspaces: [...first.workspaces, one('design-invoices', 'design-invoices')] }, ...rest] };
}
