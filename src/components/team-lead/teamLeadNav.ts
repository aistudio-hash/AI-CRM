import type { NavWorkspace, RoleMenu } from '../layout/roleNav';

/** The pages of the Team Lead dashboard (also listed in TeamLeadDashboard.tsx for the remembered page). */
export type TeamLeadPage =
  | 'overview' | 'my-leads' | 'my-potential' | 'my-onboarding' | 'my-part-payments' | 'customers' | 'assigned-tasks' | 'performance' | 'field-visits'
  | 'team-members' | 'chat' | 'raise-issue' | 'work-reports' | 'notifications' | 'crocodial' | 'crocodial-me' | 'crocodial-leads' | 'my-income'
  | 'incentive-setup' | 'telecaller-performance' | 'quotations' | 'demo-performance';

type W = NavWorkspace<TeamLeadPage>;
const tab = (page: TeamLeadPage, label: string) => ({ page, label, segment: '' });
const one = (id: W['id'], page: TeamLeadPage, label?: string): W => ({ id, label, tabs: [tab(page, '')] });

/**
 * The Sales Team Lead's menu (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md Appendix A, pull request 1.3).
 * Phone tabs: Home · Leads · Crocodial (Field visits when there is no Crocodial) · Team · Tasks. Team Leads do not assign leads, so there is
 * no Lead assignment. Team Leads of other (General) teams keep their menu until project 4. Navigation only: the database limits a Team Lead
 * to their own team.
 */
export function salesTeamLeadMenu(o: { crocodialSelf: boolean; crocodialTeam: boolean; chatUnread?: number; reportsBadge?: number }): RoleMenu<TeamLeadPage> {
  const croc = [
    ...(o.crocodialSelf ? [tab('crocodial-me', 'My calls')] : []),
    // the Crocodial Leads page (20270417000200): a Team Lead of connected people sees the team's leads, otherwise their own
    ...(o.crocodialSelf || o.crocodialTeam ? [tab('crocodial-leads', o.crocodialTeam ? 'Team leads' : 'My leads')] : []),
    ...(o.crocodialTeam ? [tab('crocodial', 'Team activity')] : [])
  ];
  return {
    groups: [
      { workspaces: [
        one('home', 'overview'),
        { id: 'pipeline', tabs: [tab('my-leads', 'My leads'), tab('my-potential', 'My potential customers'), tab('my-onboarding', 'My onboarding'), tab('my-part-payments', 'My payment status')] },
        ...(croc.length ? [{ id: 'crocodial' as const, tabs: croc }] : []),
        one('field-visits', 'field-visits'),
        { id: 'team-tasks', tabs: [tab('assigned-tasks', 'Assign and follow')] }
      ] },
      { label: 'Selling', workspaces: [one('quotations', 'quotations'), { id: 'demos', tabs: [tab('demo-performance', 'Performance')] }, one('customers', 'customers', 'Team customers')] },
      { label: 'Team', workspaces: [{ id: 'team', tabs: [tab('team-members', 'Members and access'), tab('performance', 'Team performance'),
        tab('telecaller-performance', 'Telecaller performance'), tab('incentive-setup', 'Incentive setup')] }] },
      { label: 'Me', workspaces: [{ ...one('daily-reports', 'work-reports'), badge: o.reportsBadge || undefined }] },
      { label: 'Help', workspaces: [{ ...one('chat', 'chat'), badge: o.chatUnread || undefined }, one('notifications', 'notifications'), one('raise-issue', 'raise-issue')] }
    ],
    mobileTabs: [{ workspace: 'home' }, { workspace: 'pipeline', label: 'Leads' }, croc.length ? { workspace: 'crocodial' } : { workspace: 'field-visits', label: 'Visits' },
      { workspace: 'team' }, { workspace: 'team-tasks', label: 'Tasks' }],
    aliases: {},
    extraPages: [{ page: 'my-income', segment: 'my-income' }]
  };
}
