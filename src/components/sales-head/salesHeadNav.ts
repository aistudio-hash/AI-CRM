import type { ShellNavGroup } from '../layout/shell';
import { toShellGroups, type NavGroup, type NavWorkspace, type RoleMenu } from '../layout/roleNav';
import type { WorkspaceId } from '../layout/workspaces';
import type { SalesHeadPage } from './salesHeadPaths';

/**
 * The menu of the Sales Department Head and the Sales CEO (Operations Head): one dashboard, two roles
 * (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md Appendix A, pull request 1.3). Workspaces with tabs: Home,
 * Sales pipeline, Lead assignment, Crocodial (only when there is something to show; a CEO always has the Integration), Field visits,
 * Demos, Quotations, Team tasks, Team, Reports and income, Sales settings, Help. Phone tabs: Home · Leads · Assign · Crocodial · Team
 * (Team tasks instead of Crocodial when there is no Crocodial). Pure, so it can be tested without the app. Every page keeps its own
 * address (salesHeadPaths.ts): this dashboard does not use the tab segments below for addresses.
 */
export interface SalesHeadNavOptions {
  operationsHead: boolean;
  /** The person supervises at least one unified Sales + Support department (International, Reseller): its supervision page is offered. */
  unifiedDepartments?: boolean;
  crocodialSelf: boolean;
  crocodialTeam: boolean;
  pendingUpdates: number;
  reportsBadge?: number;
  chatUnread?: number;
}

type W = NavWorkspace<SalesHeadPage>;
const tab = (page: SalesHeadPage, label: string) => ({ page, label, segment: '' });
const one = (id: W['id'], page: SalesHeadPage): W => ({ id, tabs: [tab(page, '')] });

export function salesHeadMenu(o: SalesHeadNavOptions): RoleMenu<SalesHeadPage> {
  const ceo = o.operationsHead;
  const crocodialTabs = [
    ...(o.crocodialTeam ? [tab('crocodial', ceo ? 'Overview' : 'Department activity')] : []),
    ...(o.crocodialSelf ? [tab('crocodial-me', 'My calls')] : []),
    // the Crocodial Leads page (20270417000200): a head of connected people sees the department's leads, otherwise their own
    ...(o.crocodialSelf || o.crocodialTeam ? [tab('crocodial-leads', o.crocodialTeam ? 'Leads' : 'My leads')] : []),
    ...(ceo ? [tab('crocodial-setup', 'Integration')] : [])
  ];
  const top: W[] = [
    { id: 'home', tabs: [...(ceo ? [tab('operations', 'Operations')] : []), tab('overview', 'Overview'), ...(ceo && o.unifiedDepartments ? [tab('unified-supervision', 'International & Reseller')] : [])] },
    { id: 'pipeline', tabs: [tab('leads-list', 'Department leads'), tab('my-leads', 'My leads'), tab('my-potential', 'My potential customers'),
      tab('my-onboarding', 'My onboarding'), tab('my-part-payments', 'My payment status')] },
    // Lead Assign and Sheet Upload were the same page: one tab. The CEO assigns field leads in the Sales departments they run (project 2).
    { id: 'lead-assignment', tabs: [tab('sheet-upload', 'Import leads'), tab('field-visit-leads', 'Field leads waiting'), tab('telecaller-sheets', 'Calling lists')] },
    ...(crocodialTabs.length ? [{ id: 'crocodial' as const, tabs: crocodialTabs }] : []),
    { id: 'field-visits', tabs: [tab('field-tracking', 'Active visits')] },
    { id: 'demos', tabs: [tab('demo-performance', 'Performance'), tab('demo-setup', 'Setup')] },
    one('quotations', 'quotations')
  ];
  const groups: NavGroup<SalesHeadPage>[] = [
    { workspaces: top },
    { label: 'Team', workspaces: [
      { id: 'team-tasks', badge: o.pendingUpdates || undefined, tabs: [tab('assign-task', 'Assign'), tab('tasks', 'Daily tasks'), tab('work-updates', 'Work updates')] },
      { id: 'team', tabs: [tab('team', 'Members and access'), tab('telecallers', 'Telecallers'), tab('telecaller-performance', 'Telecaller performance'),
        tab('business-associates', 'Business Associates'), tab('performance', 'Team performance'), tab('top-performers', 'Rankings'), tab('employee-reviews', 'Internship reviews')] }
    ] },
    { label: 'Reports', workspaces: [{ id: 'reports', label: 'Reports and income', badge: o.reportsBadge || undefined,
      tabs: [tab('reports', 'Sales reports'), tab('work-reports', 'Daily reports'), tab('income', 'Department income'), tab('incentive-setup', 'Incentive setup')] }] },
    { label: 'Settings', workspaces: [{ id: 'sales-settings', tabs: [...(ceo ? [tab('lead-tags', 'Lead tags')] : []), ...(ceo ? [] : [tab('lead-whatsapp', 'Welcome WhatsApp')]),
      tab('service-prices', 'Service prices'), tab('notices', 'Client notices')] }] },
    { label: 'Help', workspaces: [{ ...one('chat', 'chat'), badge: o.chatUnread || undefined }, one('notifications', 'notifications'), one('raise-issue', 'raise-issue')] }
  ];
  return {
    groups,
    mobileTabs: [{ workspace: 'home' }, { workspace: 'pipeline', label: 'Leads' }, { workspace: 'lead-assignment', label: 'Assign' },
      crocodialTabs.length ? { workspace: 'crocodial' } : { workspace: 'team-tasks', label: 'Tasks' }, { workspace: 'team' }],
    aliases: { 'leads-assign': 'sheet-upload' },
    extraPages: [{ page: 'my-income', segment: 'my-income' }]
  };
}

/** The desktop menu of the Sales Head dashboard (one entry per workspace) with the badges on their workspaces. */
export function salesHeadNavGroups(o: SalesHeadNavOptions): ShellNavGroup[] {
  return toShellGroups(salesHeadMenu(o));
}
export type { WorkspaceId };
