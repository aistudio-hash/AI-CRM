import type { NavWorkspace, RoleMenu } from '../layout/roleNav';
import type { PipelineSection } from '../team-member/pipeline/PipelineWorkspace';
import type { HeadPage } from '../tasks/head/HeadOverview';

/**
 * The Support menus (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md Appendix A, pull request 1.4). Support work is
 * grouped by what it is about: Customers, Support desk (tickets and service delivery), Billing and renewals, the member's own Sales leads,
 * Crocodial (their calls; Support lead tags from Crocodial are a later decision), tasks. Navigation only: the database decides what a Support
 * member or Team Lead may see. Support leads are never routed into Sales workflows by this menu.
 */
export type SupportMemberSection =
  | 'customers' | 'my-clients' | 'tasks' | 'add-customer' | 'import' | 'tickets' | 'invoices' | 'notifications' | 'chat' | 'raise-issue' | 'work-reports'
  | PipelineSection | 'delivery' | 'client-documents' | 'client-calendar' | 'recharges' | 'crocodial-calls' | 'crocodial-leads';

export type SupportLeadSection =
  | 'dashboard' | 'customers' | 'import' | 'leads' | 'delivery' | 'client-documents' | 'client-calendar' | 'tasks' | 'performance' | 'work-reports' | 'tickets'
  | 'invoices' | 'recharges' | 'handovers' | 'team' | 'raise-issue' | 'chat' | 'notifications' | 'crocodial' | 'crocodial-me';

const tab = <P extends string>(page: P, label: string, segment = '') => ({ page, label, segment });
const one = <P extends string>(id: NavWorkspace<P>['id'], page: P): NavWorkspace<P> => ({ id, tabs: [tab(page, '')] });
/** Every old page id was its own address segment: the same ids resolve as aliases. */
const selfAliases = <P extends string>(ids: readonly P[]): Record<string, P> => Object.fromEntries(ids.map(id => [id, id]));

export function supportMemberMenu(o: { chatUnread?: number; reportsBadge?: number; notificationsUnread?: number } = {}): RoleMenu<SupportMemberSection> {
  type P = SupportMemberSection;
  return {
    groups: [
      { workspaces: [
        one<P>('home', 'customers'),
        { id: 'customers', tabs: [tab<P>('my-clients', 'My clients'), tab<P>('add-customer', 'Add customer', 'add'), tab<P>('import', 'Import', 'import'),
          tab<P>('client-documents', 'Documents', 'documents'), tab<P>('client-calendar', 'Calendar', 'calendar')] },
        { id: 'support-desk', tabs: [tab<P>('tickets', 'Tickets'), tab<P>('delivery', 'Service delivery', 'service-delivery')] },
        { id: 'billing', tabs: [tab<P>('invoices', 'Invoices'), tab<P>('recharges', 'Recharges', 'recharges')] },
        { id: 'pipeline', label: 'Sales leads', tabs: [tab<P>('leads', 'My leads'), tab<P>('potential', 'Potential customers', 'potential-customers'),
          tab<P>('onboarding', 'Onboarding', 'onboarding'), tab<P>('part-payments', 'Payment status', 'payment-status')] },
        { id: 'crocodial', tabs: [tab<P>('crocodial-calls', 'My calls'), tab<P>('crocodial-leads', 'Follow-ups', 'follow-ups')] },
        one<P>('my-tasks', 'tasks')
      ] },
      { label: 'Me', workspaces: [{ ...one<P>('daily-reports', 'work-reports'), badge: o.reportsBadge || undefined }] },
      { label: 'Help', workspaces: [{ ...one<P>('chat', 'chat'), badge: o.chatUnread || undefined }, { ...one<P>('notifications', 'notifications'), badge: o.notificationsUnread || undefined },
        one<P>('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'customers' }, { workspace: 'support-desk', label: 'Tickets' }, { workspace: 'crocodial' }, { workspace: 'my-tasks', label: 'Tasks' }],
    aliases: selfAliases<P>(['my-clients', 'tasks', 'add-customer', 'import', 'tickets', 'invoices', 'notifications', 'chat', 'raise-issue', 'work-reports',
      'leads', 'potential', 'onboarding', 'part-payments', 'delivery', 'client-documents', 'client-calendar', 'recharges'])
  };
}

export function supportLeadMenu(o: { chatUnread?: number; reportsBadge?: number; notificationsUnread?: number; handoversWaiting?: number } = {}): RoleMenu<SupportLeadSection> {
  type P = SupportLeadSection;
  return {
    groups: [
      { workspaces: [
        one<P>('home', 'dashboard'),
        { id: 'customers', badge: o.handoversWaiting || undefined, tabs: [tab<P>('customers', 'Customers'), tab<P>('handovers', 'Client handover', 'handover'),
          tab<P>('import', 'Import', 'import'), tab<P>('client-documents', 'Documents', 'documents'), tab<P>('client-calendar', 'Calendar', 'calendar'),
          tab<P>('leads', 'Team\'s sales leads', 'sales-leads')] },
        { id: 'support-desk', tabs: [tab<P>('tickets', 'Tickets'), tab<P>('delivery', 'Service delivery', 'service-delivery')] },
        { id: 'billing', tabs: [tab<P>('invoices', 'Invoices'), tab<P>('recharges', 'Recharges', 'recharges')] },
        { id: 'crocodial', tabs: [tab<P>('crocodial', 'Team calls'), tab<P>('crocodial-me', 'My calls', 'mine')] }
      ] },
      { label: 'Team', workspaces: [{ id: 'team-tasks', tabs: [tab<P>('tasks', 'Assign and follow')] },
        { id: 'team', tabs: [tab<P>('team', 'Members and access'), tab<P>('performance', 'Team performance', 'performance')] }] },
      { label: 'Reports', workspaces: [{ ...one<P>('daily-reports', 'work-reports'), badge: o.reportsBadge || undefined }] },
      { label: 'Help', workspaces: [{ ...one<P>('chat', 'chat'), badge: o.chatUnread || undefined }, { ...one<P>('notifications', 'notifications'), badge: o.notificationsUnread || undefined },
        one<P>('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'customers' }, { workspace: 'support-desk', label: 'Support' }, { workspace: 'crocodial' }, { workspace: 'team' }],
    aliases: selfAliases<P>(['customers', 'import', 'leads', 'delivery', 'client-documents', 'client-calendar', 'tasks', 'performance', 'work-reports', 'tickets',
      'invoices', 'recharges', 'handovers', 'team', 'raise-issue', 'chat', 'notifications'])
  };
}

/**
 * The Support Department Head (DepartmentHeadDashboard, Support side; project 4, design Appendix A "Support Team Lead and Support Department
 * Head"). The same workspaces as the Support Team Lead, with the head's own pages; phone tabs Home · Customers · Support · Crocodial · Team
 * (Tasks when the department has no Crocodial). Accounts, a head with no side and the CEOs keep their menu. The page is still remembered in
 * the browser (no address of its own), as before.
 */
export function supportHeadMenu(o: { crocodialTeam: boolean; handoversWaiting?: number; pendingUpdates?: number; reportsBadge?: number; chatUnread?: number }): RoleMenu<HeadPage> {
  type P = HeadPage;
  return {
    groups: [
      { workspaces: [
        one<P>('home', 'overview'),
        { id: 'customers', badge: o.handoversWaiting || undefined, tabs: [tab<P>('customers', 'Customers'), tab<P>('clients', 'Client handover'), tab<P>('import', 'Import'),
          tab<P>('leads', 'Leads'), tab<P>('notices', 'Client notices')] },
        { id: 'support-desk', tabs: [tab<P>('support', 'Support desk')] },
        { id: 'billing', tabs: [tab<P>('invoices', 'Invoices'), tab<P>('recharges', 'Recharges')] },
        ...(o.crocodialTeam ? [{ id: 'crocodial' as const, tabs: [tab<P>('crocodial', 'Team calls')] }] : [])
      ] },
      { label: 'Team', workspaces: [
        { id: 'team-tasks', badge: o.pendingUpdates || undefined, tabs: [tab<P>('assign', 'Assign'), tab<P>('completed-tasks', 'Completed'), tab<P>('work-updates', 'Work updates'), tab<P>('reports', 'Task reports'),
          tab<P>('daily', 'Daily tasks'), tab<P>('activity', 'Team activity')] },
        { id: 'team', tabs: [tab<P>('team', 'Members and access'), tab<P>('performance', 'Team performance'), tab<P>('top-performers', 'Rankings'),
          tab<P>('team-attendance', 'Team attendance'), tab<P>('employee-reviews', 'Internship reviews')] }
      ] },
      { label: 'Reports', workspaces: [{ id: 'reports', label: 'Reports and income', badge: o.reportsBadge || undefined,
        tabs: [tab<P>('work-reports', 'Daily reports'), tab<P>('income', 'Department income'), tab<P>('incentive-setup', 'Incentive setup')] }] },
      { label: 'Help', workspaces: [{ ...one<P>('chat', 'chat'), badge: o.chatUnread || undefined }, one<P>('notifications', 'notifications'), one<P>('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'customers' }, { workspace: 'support-desk', label: 'Support' },
      o.crocodialTeam ? { workspace: 'crocodial' } : { workspace: 'team-tasks', label: 'Tasks' }, { workspace: 'team' }],
    aliases: {}
  };
}
