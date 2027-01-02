import React, { useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useWorkTasks } from '../../lib/workTasks';
import { LeaveCenter } from '../leave/LeaveCenter';
import { NotificationBell } from '../notifications/NotificationBell';
import { ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { useNegotiationPage } from '../quotations/negotiationShared';
import { IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { DashboardShell } from '../layout/shell';
import { HEAD_PAGES, HeadOverview, useWaitingForLead, type HeadPage } from './head/HeadOverview';
import { HeadSearch } from './head/HeadSearch';
import { WorkUpdatesPanel, useWorkUpdateCounts } from './WorkUpdates';
import { useOpenWorkUpdateRequest } from './workUpdateEvents';
import { useRememberedPage } from '../../hooks/useRememberedPage';
import { HeadCustomersPage, supportTeamPeople } from '../department-head/HeadCustomersPage';
import { TeamAttendanceSummary } from '../attendance/TeamAttendance';
import { OperationsDashboard } from '../operations/OperationsDashboard';
import { AccountsConfirmations } from '../accounts/AccountsConfirmations';
import { lazyPage } from '../../lib/lazyPage';
import { mobileTabItems, pageOfNav, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { supportHeadMenu } from '../support-member/supportNav';
import { departmentHeadMenu, withDesignInvoices } from './head/headNav';
import { CrocodialTeamPanel, useCrocodialNav } from '../crocodial/CrocodialTeamPanel';
// Pages opened from the menu: their code is downloaded when the page is first opened, not with the dashboard (src/lib/lazyPage.tsx).
const HandoverBoard = lazyPage(() => import('../handover/HandoverBoard'), 'HandoverBoard');
const ClientNotices = lazyPage(() => import('../notices/ClientNotices'), 'ClientNotices');
const ExistingCustomerImport = lazyPage(() => import('../support/ExistingCustomerImport'), 'ExistingCustomerImport');
const AccountsPlans = lazyPage(() => import('../accounts/AccountsPlans'), 'AccountsPlans');
const DepartmentIncome = lazyPage(() => import('../reports/DepartmentIncome'), 'DepartmentIncome');
const TeamMemberManagement = lazyPage(() => import('../common/TeamMemberManagement'), 'TeamMemberManagement');
const SupportDeskPage = lazyPage(() => import('../support-member/SupportDeskPage'), 'SupportDeskPage');
const TeamActivityPage = lazyPage(() => import('../support-member/TeamActivityPage'), 'TeamActivityPage');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const QuotationsPage = lazyPage(() => import('../quotations/QuotationsPage'), 'QuotationsPage');
const DemoPerformancePage = lazyPage(() => import('../demo-pipeline/DemoPerformancePage'), 'DemoPerformancePage');
const HeadAssign = lazyPage(() => import('./head/HeadAssign'), 'HeadAssign');
const MyReviews = lazyPage(() => import('../hr/reviews/MyReviews'), 'MyReviews');
const HeadReports = lazyPage(() => import('./head/HeadReports'), 'HeadReports');
const HeadDaily = lazyPage(() => import('./head/HeadDaily'), 'HeadDaily');
const PerformanceHub = lazyPage(() => import('../performance/PerformanceHub'), 'PerformanceHub');
const TopPerformersPage = lazyPage(() => import('../top-performers/TopPerformersPage'), 'TopPerformersPage');
const ContactSheets = lazyPage(() => import('../telecaller/ContactSheets'), 'ContactSheets');
const ServicePrices = lazyPage(() => import('../business-associate/ServicePrices'), 'ServicePrices');
const HeadAttendancePage = lazyPage(() => import('../department-head/HeadAttendancePage'), 'HeadAttendancePage');
const HeadLeadsPage = lazyPage(() => import('../department-head/HeadLeadsPage'), 'HeadLeadsPage');
const HeadInvoicesPage = lazyPage(() => import('../department-head/HeadInvoicesPage'), 'HeadInvoicesPage');
const RechargesPage = lazyPage(() => import('../recharges/RechargesPage'), 'RechargesPage');
const DesignInvoices = lazyPage(() => import('../design-invoices/DesignInvoices'), 'default');
const IncentiveSetup = lazyPage(() => import('../income/IncentiveSetup'), 'IncentiveSetup');

/**
 * Department Head dashboard (the design handoff): grouped navigation, a search bar, and these pages.
 *   Overview    - the day at a glance, from real tasks, hand-overs and tickets.
 *   Assign      - give a task to a Team Lead; see how the lead split it and every update that came back.
 *   Reports     - how much work is completed / not, per team lead and member.
 *   Daily Tasks - what was due on a day and how much of it is completed.
 *   The rest are the existing hand-over, customer, support, notice, staff and notification pages.
 */
// The page the head was on, kept while the dashboard is re-opened for another department (the page does not reset to the Overview).
let lastHeadPage: HeadPage | null = null;

export const DepartmentHeadDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const isAccounts = profile?.department?.slug === 'accounts';
  const supportSide = profile?.headDivision === 'SUPPORT';
  const operationsHead = !!profile?.isOperationsHead;
  const designStudio = profile?.department?.slug === 'designstudio' && !operationsHead;
  const [nav, setNav] = useRememberedPage<HeadPage>('department-head', lastHeadPage ?? (isAccounts ? 'payments' : operationsHead ? 'operations' : 'overview'), HEAD_PAGES);
  const [taskQuery, setTaskQuery] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  // the Overview's "Add lead": opens the Leads page with the form already open (a number, so asking twice works)
  const [addLead, setAddLead] = useState(0);
  const data = useWorkTasks();
  const waiting = useWaitingForLead();
  const chatUnread = useChatNavBadge();
  useOpenChatRequest(React.useCallback(() => setNav('chat'), []));
  useOpenIssuesRequest(React.useCallback(() => setNav('raise-issue'), []));
  const reportsBadge = useReportsBadge();
  useOpenReportsRequest(React.useCallback(() => setNav('work-reports'), []));
  useOpenWorkUpdateRequest(React.useCallback(() => setNav('work-updates'), []));
  const negotiation = useNegotiationPage(nav === 'quotations', React.useCallback(() => setNav('quotations'), []));
  const updateCounts = useWorkUpdateCounts();

  // Every Department Head variant has a menu of workspaces with tabs and five phone tabs (project 4): the Support Department Head its own
  // (design Appendix A), the Accounts head, a head with no side and the CEOs the approved proposal's
  // (docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md). Each keeps exactly the pages it had before.
  const supportHead = supportSide && !isAccounts && !operationsHead;
  const crocodial = useCrocodialNav(null, supportHead);
  const menu = useMemo(() => {
    const badges = { handoversWaiting: waiting || 0, pendingUpdates: updateCounts?.pending || 0, reportsBadge, chatUnread };
    const base = supportHead ? supportHeadMenu({ crocodialTeam: crocodial.team, ...badges })
      : departmentHeadMenu({ accounts: isAccounts, supportSide, ceo: operationsHead, ...badges });
    return designStudio ? withDesignInvoices(base) : base;
  }, [designStudio, supportHead, crocodial.team, isAccounts, supportSide, operationsHead, waiting, updateCounts?.pending, reportsBadge, chatUnread]);
  const shellGroups = useMemo(() => toShellGroups(menu), [menu]);
  const current = workspaceOfPage(menu, nav);

    // A Support Department Head may add a customer by hand (not only by sheet); it goes to an active Support team member of the department they work in.
  const supportPeople = useMemo(
    () => (supportSide ? supportTeamPeople(data.people, data.teams, profile?.departmentId) : undefined),
    [supportSide, data.people, data.teams, profile?.departmentId]
  );

  const pages = useMemo(() => menu.groups.flatMap(g => g.workspaces.flatMap(w => w.tabs.map(t => ({ id: t.page, label: t.label || workspaceLabel(w) })))), [menu]);
  const go = (p: HeadPage) => {
    lastHeadPage = p;
    // leaving the Leads page ends the Overview's "open the lead form" request, so the next visit starts on the list
    if (p !== 'leads') setAddLead(0);
    setNav(p);
  };
  // a page this department does not have (for example Accounts' Payment confirmations): its own first page, never a blank or stale one
  React.useEffect(() => {
    // (Crocodial is offered once the capabilities have loaded: a remembered Crocodial page is not thrown away while they load)
    if (!pages.some(p => p.id === nav) && !(supportHead && nav === 'crocodial')) setNav(isAccounts ? 'payments' : operationsHead ? 'operations' : 'overview');
  }, [pages, nav, isAccounts, operationsHead, supportHead]);

  return (
    <DashboardShell
      title="Amuwa"
      subtitle={operationsHead ? `CEO · ${profile?.department?.name || 'Departments'}` : profile?.department?.name || 'Department'}
      ariaLabel={operationsHead ? 'CEO navigation' : 'Department Head navigation'}
      groups={shellGroups}
      active={current?.id ?? nav}
      onSelect={id => go(pageOfNav(menu, id, isAccounts ? 'payments' : 'overview') as HeadPage)}
      mobileTabs={mobileTabItems(menu, nav)}
      searchExtra={searchTabEntries(menu)}
      user={{ name: user?.name || (operationsHead ? 'CEO' : 'Department Head'), role: operationsHead ? 'CEO' : 'Department Head' }}
      onSignOut={() => void logout()}
      flush={nav === 'chat'}
      wide={nav === 'team'}
      topLeft={
        <HeadSearch
          data={data}
          pages={pages}
          onPage={go}
          onTask={q => {
            setTaskQuery(q);
            go('assign');
          }}
          onCustomers={q => {
            setCustomerQuery(q);
            go('customers');
          }}
        />
      }
      topActions={
        <>
          <LeaveCenter />
          <NotificationBell />
        </>
      }
    >
      {data.error && (
        <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm" role="alert">
          {data.error}
        </div>
      )}
      {current && current.tabs.length > 1 && nav !== 'chat' && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={nav} onSelect={id => go(id as HeadPage)}
          tabs={current.tabs.map(t => ({ id: t.page, label: t.label }))} />
      )}
      {nav === 'overview' && <div className="mb-6"><TeamAttendanceSummary /></div>}
      {nav === 'overview' && <HeadOverview data={data} go={go} onAddLead={() => { setAddLead(n => n + 1); go('leads'); }} />}
      {nav === 'operations' && operationsHead && <OperationsDashboard />}
      {nav === 'quotations' && <QuotationsPage key={negotiation.key} canApprove={operationsHead} negotiationFor={negotiation.negotiationFor} />}
      {nav === 'demo-performance' && operationsHead && <DemoPerformancePage showGap />}
      {nav === 'assign' && <HeadAssign data={data} query={taskQuery} />}
      {nav === 'work-updates' && <WorkUpdatesPanel />}
      {nav === 'reports' && <HeadReports data={data} />}
      {nav === 'performance' && <PerformanceHub mode="DEPARTMENT_HEAD" />}
      {nav === 'top-performers' && <TopPerformersPage mode={operationsHead ? 'COMPANY' : 'DEPARTMENT_HEAD'} />}
      {nav === 'daily' && <HeadDaily data={data} />}
      {nav === 'activity' && <TeamActivityPage />}
      {nav === 'support' && <SupportDeskPage />}
      {nav === 'clients' && <HandoverBoard role="DEPARTMENT_HEAD" />}
      {nav === 'leads' && !isAccounts && <HeadLeadsPage startAdd={addLead} />}
      {nav === 'customers' && (
        <HeadCustomersPage initialSearch={customerQuery} waitingForLead={waiting} onOpenHandovers={() => go('clients')} addCustomerPeople={supportPeople} />
      )}
      {nav === 'invoices' && !isAccounts && <HeadInvoicesPage />}
      {nav === 'recharges' && supportSide && <RechargesPage />}
      {nav === 'team-attendance' && <HeadAttendancePage />}
      {nav === 'employee-reviews' && <MyReviews showSummary={operationsHead} />}
      {nav === 'notices' && <ClientNotices />}
      {nav === 'import' && <ExistingCustomerImport onDone={() => go('customers')} />}
      {nav === 'payments' && <AccountsConfirmations />}
      {nav === 'plans' && <AccountsPlans />}
      {nav === 'income' && <DepartmentIncome own />}
      {nav === 'incentive-setup' && !isAccounts && (supportSide || operationsHead) && <IncentiveSetup side={operationsHead ? undefined : 'SUPPORT'} />}
      {nav === 'telecaller-sheets' && !supportSide && <ContactSheets />}
      {nav === 'service-prices' && !supportSide && <ServicePrices />}
      {nav === 'design-invoices' && designStudio && <DesignInvoices />}
      {nav === 'chat' && <ChatRoute />}
      {nav === 'raise-issue' && <IssuesRoute />}
      {nav === 'work-reports' && <ReportsRoute />}
      {nav === 'notifications' && <NotificationsPage />}
      {nav === 'crocodial' && supportHead && <CrocodialTeamPanel title="Team Crocodial calls" />}
      {nav === 'team' && <TeamMemberManagement departmentSlug={profile?.department?.slug || ''} />}
    </DashboardShell>
  );
};
