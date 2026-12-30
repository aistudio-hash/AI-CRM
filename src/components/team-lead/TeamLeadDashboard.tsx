import React, { useMemo, useState } from 'react';
import { Bell, Briefcase, ClipboardList, Headphones, LayoutDashboard, LineChart, ListChecks, Navigation, PhoneCall, SlidersHorizontal, UserPlus, Users , FileText, Trophy } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { FieldVisitTrackerView } from '../common/FieldVisitTrackerView';
import { ActiveFieldVisits } from '../field-visit/ActiveFieldVisits';
import { ScopeOverviewPanel } from '../common/ScopeOverviewPanel';
import { CHAT_NAV, ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { useNegotiationPage } from '../quotations/negotiationShared';
import { ISSUES_NAV, IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { DashboardShell, PageTitle, type ShellNavGroup } from '../layout/shell';
import { LeaveCenter } from '../leave/LeaveCenter';
import { REPORTS_NAV, ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { NotificationBell } from '../notifications/NotificationBell';
import { useOpenWorkUpdateRequest } from '../tasks/workUpdateEvents';
import { PipelineWorkspace, type PipelineSection } from '../team-member/pipeline/PipelineWorkspace';
import { LeadsWithFollowUps } from '../team-member/pipeline/LeadsWithFollowUps';
import { usePipelineCounts } from '../team-member/pipeline/shared';
import { CrocodialTeamPanel, useCrocodialNav } from '../crocodial/CrocodialTeamPanel';
import { useRememberedPage } from '../../hooks/useRememberedPage';
import { lazyPage } from '../../lib/lazyPage';
import { HeldHandoversPanel } from '../business-associate/HeldHandoversPanel';
import { salesTeamLeadMenu } from './teamLeadNav';
import { mobileTabItems, pageOfNav, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { generalLeadPhoneTabs } from '../layout/phoneTabs';
// Pages opened from the menu: their code is downloaded when the page is first opened, not with the dashboard (src/lib/lazyPage.tsx).
const TeamMemberManagement = lazyPage(() => import('../common/TeamMemberManagement'), 'TeamMemberManagement');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const PerformanceHub = lazyPage(() => import('../performance/PerformanceHub'), 'PerformanceHub');
const TeamLeadTasksView = lazyPage(() => import('../tasks/TeamLeadTasksView'), 'TeamLeadTasksView');
const TeamCustomers = lazyPage(() => import('./TeamCustomers'), 'TeamCustomers');
const CrocodialActivityPanel = lazyPage(() => import('../crocodial/CrocodialActivity'), 'CrocodialActivityPanel');
const CrocodialLeadsPanel = lazyPage(() => import('../crocodial/CrocodialLeads'), 'CrocodialLeadsPanel');
const OpenWalletInstead = lazyPage(() => import('../wallet/OpenWalletInstead'), 'OpenWalletInstead');
const QuotationsPage = lazyPage(() => import('../quotations/QuotationsPage'), 'QuotationsPage');
const DemoPerformancePage = lazyPage(() => import('../demo-pipeline/DemoPerformancePage'), 'DemoPerformancePage');
const IncentiveSetup = lazyPage(() => import('../income/IncentiveSetup'), 'IncentiveSetup');
const TelecallerPerformance = lazyPage(() => import('../hr/performance/TelecallerPerformance'), 'TelecallerPerformance');
const SalesMotivationBoard = lazyPage(() => import('../sales-motivation/SalesMotivationBoard'), 'SalesMotivationBoard');
const TeamSalesPerformance = lazyPage(() => import('../sales-performance/TeamSalesPerformance'), 'TeamSalesPerformance');

export const TEAM_LEAD_NAVS = ['overview', 'my-leads', 'my-potential', 'my-onboarding', 'my-part-payments', 'customers', 'assigned-tasks', 'performance', 'field-visits', 'team-members', 'chat', 'raise-issue', 'work-reports', 'notifications', 'crocodial', 'crocodial-me', 'crocodial-leads', 'my-income', 'incentive-setup', 'telecaller-performance', 'quotations', 'demo-performance', 'motivation-board', 'sales-performance'] as const;
export type TeamLeadNav = (typeof TEAM_LEAD_NAVS)[number];

const MY_SECTION: Record<'my-leads' | 'my-potential' | 'my-onboarding' | 'my-part-payments', PipelineSection> = {
  'my-leads': 'leads', 'my-potential': 'potential', 'my-onboarding': 'onboarding', 'my-part-payments': 'part-payments'
};
const MY_NAV: Record<PipelineSection, TeamLeadNav> = { leads: 'my-leads', potential: 'my-potential', onboarding: 'my-onboarding', 'part-payments': 'my-part-payments' };

interface TeamLeadDashboardProps {
  currentUserId: string;
  userName: string;
}

/**
 * Team Lead (Sales and the other non-Support teams). Support Team Leads have their own dashboard.
 * Every figure comes from the database, limited to the Team Lead's own team (GET /dashboard/scope-overview and the customer pipeline).
 * An earlier version ran on a browser-only demo store with made-up people and numbers: it is gone.
 */
export const TeamLeadDashboard: React.FC<TeamLeadDashboardProps> = ({ userName }) => {
  const { profile, logout } = useAuth();
  const [nav, setNav] = useRememberedPage<TeamLeadNav>('team-lead', 'overview', TEAM_LEAD_NAVS);
  const { counts: pipelineCounts } = usePipelineCounts();
  // bumped on every sidebar click so choosing a section again returns to its list
  const [navNonce, setNavNonce] = useState(0);
  const chatUnread = useChatNavBadge();
  useOpenChatRequest(React.useCallback(() => setNav('chat'), []));
  useOpenIssuesRequest(React.useCallback(() => setNav('raise-issue'), []));
  const reportsBadge = useReportsBadge();
  const crocodial = useCrocodialNav();
  useOpenReportsRequest(React.useCallback(() => setNav('work-reports'), []));
  useOpenWorkUpdateRequest(React.useCallback(() => setNav('assigned-tasks'), []));
  const negotiation = useNegotiationPage(nav === 'quotations', React.useCallback(() => setNav('quotations'), []));

  const sales = profile?.team?.division === 'SALES';
  // Support Team Leads pass Support incentive amounts down too (20270314000100); My Income stays a Sales page
  const support = profile?.team?.division === 'SUPPORT';
  // a remembered Income page of a Team Lead who is not in Sales (or has moved) opens the overview instead of a blank page
  React.useEffect(() => {
    if (profile && ((!sales && nav === 'my-income') || (!sales && !support && nav === 'incentive-setup') || (!sales && nav === 'quotations'))) setNav('overview');
  }, [profile, sales, support, nav]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups: ShellNavGroup[] = useMemo(
    () => [
      { items: [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }] },
      {
        label: 'Sales',
        items: [
          // the Team Lead's own leads, worked through the same Leads -> Potential -> Customer onboarding steps as a Sales Team Member's
          { id: 'my-leads-group', label: 'My Leads', icon: Briefcase, children: [{ id: 'my-leads', label: 'Leads' }, { id: 'my-potential', label: 'Potential' }, { id: 'my-onboarding', label: 'Customer onboarding' }, { id: 'my-part-payments', label: 'Part payments' }] },
          // standard quotations (20270315000100): the Team Lead's own and their team's
          ...(sales ? [{ id: 'quotations', label: 'Quotations', icon: FileText }] : []),
          // the team's telecallers and Business Associates (20270318000100)
          ...(sales ? [{ id: 'demo-performance', label: 'Demo performance', icon: LineChart }] : [])
        ]
      },
      // sales incentives (20270119000100): a Sales Team Lead's own income and the amounts they pass to their members
      ...(sales ? [{
        label: 'Income',
        items: [{ id: 'incentive-setup', label: 'Incentive setup', icon: SlidersHorizontal }]
      }] : support ? [{ label: 'Income', items: [{ id: 'incentive-setup', label: 'Incentive setup', icon: SlidersHorizontal }] }] : []),
      ...(crocodial.self || crocodial.team ? [{
        // Crocodial (read-only calling app): the Team Lead's own activity and leads when they are connected, and the connected people they lead
        label: 'Crocodial',
        items: [
          ...(crocodial.self ? [{ id: 'crocodial-me', label: 'My Crocodial Activity', icon: PhoneCall }, { id: 'crocodial-leads', label: 'My Crocodial Leads', icon: ListChecks }] : []),
          ...(crocodial.team ? [{ id: 'crocodial', label: 'Team Crocodial Activity', icon: Users }] : [])
        ]
      }] : []),
      {
        label: 'Team',
        items: [
          { id: 'customers', label: 'Team Customers', icon: Users },
          { id: 'assigned-tasks', label: 'Assign Task', icon: ClipboardList },
          { id: 'performance', label: 'Performance Management', icon: LineChart },
          // the team's Telecallers: weekly calls against target (docs/hr-dashboard-upgrade.md, Phase 3; the database limits it to this team)
          ...(sales ? [{ id: 'sales-performance', label: 'Sales Performance', icon: LineChart }, { id: 'telecaller-performance', label: 'Telecaller Performance', icon: Headphones }, { id: 'motivation-board', label: 'Motivation Leaderboard', icon: Trophy }] : []),
          { ...REPORTS_NAV, badge: reportsBadge },
          { id: 'field-visits', label: 'Field Visits', icon: Navigation }
        ]
      },
      {
        label: 'People',
        items: [
          { id: 'team-members', label: 'Team Members & Access', icon: UserPlus },
          { ...ISSUES_NAV },
          { ...CHAT_NAV, badge: chatUnread },
          { id: 'notifications', label: 'Notification Center', icon: Bell }
        ]
      }
    ],
    [chatUnread, reportsBadge, crocodial.self, crocodial.team, sales, support]
  );
  // a Sales Team Lead has the new menu (pull request 1.3): workspaces with tabs and five phone tabs; other Team Leads keep theirs for now
  const salesMenu = useMemo(() => (sales ? salesTeamLeadMenu({ crocodialSelf: crocodial.self, crocodialTeam: crocodial.team, chatUnread, reportsBadge }) : null),
    [sales, crocodial.self, crocodial.team, chatUnread, reportsBadge]);
  const current = salesMenu ? workspaceOfPage(salesMenu, nav) : undefined;
  const openNav = (id: string) => { setNav((salesMenu ? pageOfNav(salesMenu, id, 'overview') : id) as TeamLeadNav); setNavNonce(n => n + 1); };

  return (
    <DashboardShell
      title="Amuwa"
      subtitle={profile?.team?.name ? `${profile.team.name} team` : 'Team Lead'}
      ariaLabel="Team Lead navigation"
      groups={salesMenu ? toShellGroups(salesMenu) : groups}
      active={current?.id ?? nav}
      onSelect={openNav}
      mobileTabs={salesMenu ? mobileTabItems(salesMenu, nav) : generalLeadPhoneTabs(nav)}
      searchExtra={salesMenu ? searchTabEntries(salesMenu) : undefined}
      user={{ name: userName || 'Team Lead', role: 'Team Lead' }}
      onSignOut={() => void logout()}
      flush={nav === 'chat'}
      wide={nav === 'team-members' || nav === 'sales-performance' || nav.startsWith('my-')}
      topActions={
        <>
          <LeaveCenter />
          <NotificationBell />
        </>
      }
    >
      {current && current.tabs.length > 1 && nav !== 'chat' && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={nav} onSelect={id => { setNav(id as TeamLeadNav); setNavNonce(n => n + 1); }}
          tabs={current.tabs.map(t => ({ id: t.page, label: t.label }))} />
      )}
      {nav === 'overview' && (
        <div className="space-y-6">
          <PageTitle title={`Hello, ${userName?.split(' ')[0] || 'there'}`} subtitle="Where your team's customers are, who is carrying what, and what is overdue." />
          <ScopeOverviewPanel heading="Your team" hint="Counted from your team's real records." />
        </div>
      )}
      {(nav === 'my-leads' || nav === 'my-potential' || nav === 'my-onboarding' || nav === 'my-part-payments') && (
        <PipelineWorkspace section={MY_SECTION[nav]} counts={pipelineCounts} ownOnly resetKey={navNonce} onNavigate={s => setNav(MY_NAV[s])} />
      )}
      {nav === 'customers' && (sales ? <LeadsWithFollowUps><TeamCustomers /></LeadsWithFollowUps> : <TeamCustomers />)}
      {nav === 'telecaller-performance' && sales && <TelecallerPerformance title="Team Telecaller Performance" />}
      {nav === 'motivation-board' && sales && <SalesMotivationBoard />}
      {nav === 'sales-performance' && sales && <TeamSalesPerformance />}
      {nav === 'assigned-tasks' && <TeamLeadTasksView />}
      {nav === 'performance' && <PerformanceHub mode="TEAM_LEAD" />}
      {nav === 'field-visits' && (
        <div className="space-y-8">
          {/* visits of the lead's own Team Members, live (Field Visit pages); the earlier trip tracker stays below */}
          <ActiveFieldVisits audience="manager" />
          <FieldVisitTrackerView viewerRole="team-lead" userName={userName} />
        </div>
      )}
      {nav === 'team-members' && sales && <HeldHandoversPanel teamLead />}
      {nav === 'team-members' && (
        <TeamMemberManagement departmentSlug={profile?.department?.slug || ''} subDept={profile?.team?.division === 'SALES' ? 'sales' : profile?.team?.division === 'SUPPORT' ? 'support' : null} />
      )}
      {nav === 'chat' && <ChatRoute />}
      {nav === 'raise-issue' && <IssuesRoute />}
      {nav === 'work-reports' && <ReportsRoute />}
      {nav === 'notifications' && <NotificationsPage />}
      {nav === 'my-income' && sales && <OpenWalletInstead />}
      {nav === 'quotations' && sales && <QuotationsPage key={`${navNonce}-${negotiation.key}`} negotiationFor={negotiation.negotiationFor} />}
      {nav === 'demo-performance' && sales && <DemoPerformancePage key={navNonce} />}
      {nav === 'incentive-setup' && (sales || support) && <IncentiveSetup side={support ? 'SUPPORT' : 'SALES'} />}
      {nav === 'crocodial' && <CrocodialTeamPanel title="Team Crocodial Activity" />}
      {nav === 'crocodial-me' && <CrocodialActivityPanel title="My Crocodial Activity" showDemos={false} />}
      {nav === 'crocodial-leads' && <CrocodialLeadsPanel title="My Crocodial Leads" hideWhenOff={false} />}
    </DashboardShell>
  );
};
