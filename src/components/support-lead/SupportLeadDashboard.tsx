import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNotifications } from '../../context/NotificationContext';
import { DashboardShell } from '../layout/shell';
import { mobileTabItems, pageFromPath, pageOfNav, pathOfPage, resolvePage, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { supportLeadMenu, type SupportLeadSection } from '../support-member/supportNav';
import { CrocodialTeamPanel } from '../crocodial/CrocodialTeamPanel';
import { CrocodialActivityPanel } from '../crocodial/CrocodialActivity';
import { NotificationBell } from '../notifications/NotificationBell';
import { ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { navigateTo } from '../../utils/router';
import { useWorkTasks } from '../../lib/workTasks';
import { useSupportInvoices, useTickets } from '../../lib/support';
import { useOpenWorkUpdateRequest } from '../tasks/workUpdateEvents';
import { CustomerProfile } from '../support-member/CustomersPage';
import { TicketsWithDesk } from '../support-member/DeskTickets';
import { InvoicesPage } from '../support-member/InvoicesPage';
import { InvoiceRequests } from '../support-member/InvoiceRequests';
import { LeaveCenter } from '../leave/LeaveCenter';
import { PipelineWorkspace } from '../team-member/pipeline/PipelineWorkspace';
import { usePipelineCounts } from '../team-member/pipeline/shared';
import { TeamLeaderDashboard } from '../team-lead/dashboard/TeamLeaderDashboard';
import { lazyPage } from '../../lib/lazyPage';
// Pages opened from the menu: their code is downloaded when the page is first opened, not with the dashboard (src/lib/lazyPage.tsx).
const TeamMemberManagement = lazyPage(() => import('../common/TeamMemberManagement'), 'TeamMemberManagement');
const TeamLeadTasksView = lazyPage(() => import('../tasks/TeamLeadTasksView'), 'TeamLeadTasksView');
const HandoverBoard = lazyPage(() => import('../handover/HandoverBoard'), 'HandoverBoard');
const SupportLeadCustomers = lazyPage(() => import('../support-member/SupportLeadViews'), 'SupportLeadCustomers');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const ClientDocumentsReview = lazyPage(() => import('../client-portal/ClientDocumentsReview'), 'ClientDocumentsReview');
const ClientActivityManager = lazyPage(() => import('../client-portal/ClientActivityManager'), 'ClientActivityManager');
const DeliveryQueue = lazyPage(() => import('../delivery/DeliveryQueue'), 'DeliveryQueue');
const ExistingCustomerImport = lazyPage(() => import('../support/ExistingCustomerImport'), 'ExistingCustomerImport');
const PerformanceHub = lazyPage(() => import('../performance/PerformanceHub'), 'PerformanceHub');
const RechargesPage = lazyPage(() => import('../recharges/RechargesPage'), 'RechargesPage');

/** The team's leads: a team lead sees every lead of their team's members (the database decides), without the inbound enquiries strip. */
const SupportTeamLeads: React.FC = () => {
  const { counts } = usePipelineCounts();
  return <PipelineWorkspace section="leads" counts={counts} ownOnly onNavigate={() => undefined} />;
};

export type SupportLeadPage = SupportLeadSection;

export const SUPPORT_LEAD_BASE = (userId: string) => `/support-lead/dashboard/${userId}`;

const MENU = supportLeadMenu();
/** The page an address names (workspace and tab; every old one-segment address still works). */
export function parseSupportLeadPage(path: string): SupportLeadPage {
  return pageFromPath(MENU, path.replace(/\/+$/, '').split('/').slice(4).filter(Boolean), 'dashboard');
}

/** Tickets of the Support team: assign, reassign, escalate, resolve. */
const LeadTickets: React.FC = () => {
  const tickets = useTickets();
  const tasks = useWorkTasks();
  const invoices = useSupportInvoices();
  const [customerId, setCustomerId] = useState<string | null>(null);
  if (customerId) {
    return <CustomerProfile customerId={customerId} tickets={tickets} tasks={tasks} invoices={invoices.invoices} people={tasks.people} onBack={() => setCustomerId(null)} />;
  }
  return <TicketsWithDesk mode="manager" data={tickets} people={tasks.people} teams={tasks.teams} onOpenCustomer={setCustomerId} />;
};

/** Invoices of the Support team's customers (read-only) and the team's invoice requests. */
const LeadInvoices: React.FC = () => {
  const tickets = useTickets();
  const tasks = useWorkTasks();
  const invoices = useSupportInvoices();
  const [customerId, setCustomerId] = useState<string | null>(null);
  if (customerId) {
    return <CustomerProfile customerId={customerId} tickets={tickets} tasks={tasks} invoices={invoices.invoices} people={tasks.people} onBack={() => setCustomerId(null)} />;
  }
  return (
    <div className="space-y-6">
      <InvoicesPage data={invoices} onOpenCustomer={setCustomerId} />
      <InvoiceRequests canRequest={false} onOpenCustomer={setCustomerId} />
    </div>
  );
};

/**
 * Support Team Lead dashboard: only for Team Leads of a Support team (resolved
 * from the stored default dashboard / team division, never from a name). Every
 * page reads the CRM database through functions and RLS that limit it to the
 * lead's Support scope.
 */
export const SupportLeadDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const userId = user?.id || profile?.id || '';
  const [page, setPage] = useState<SupportLeadPage>(() => parseSupportLeadPage(window.location.pathname));

  useEffect(() => {
    const onPop = () => setPage(parseSupportLeadPage(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = (next: SupportLeadPage) => {
    const page = resolvePage(MENU, next, 'dashboard');
    setPage(page);
    const path = pathOfPage(MENU, page);
    navigateTo(path ? `${SUPPORT_LEAD_BASE(userId)}/${path}` : SUPPORT_LEAD_BASE(userId));
    window.scrollTo({ top: 0 });
  };

  const displayName = profile?.fullName || user?.name || 'Support Team Lead';
  const teamName = profile?.team?.name;
  const { unreadCount } = useNotifications();
  const chatUnread = useChatNavBadge();
  useOpenChatRequest(React.useCallback(() => setPage('chat'), []));
  useOpenWorkUpdateRequest(React.useCallback(() => setPage('tasks'), []));
  useOpenIssuesRequest(React.useCallback(() => setPage('raise-issue'), []));
  const reportsBadge = useReportsBadge();
  useOpenReportsRequest(React.useCallback(() => setPage('work-reports'), []));
  // the menu: workspaces with tabs and five phone tabs (support-member/supportNav.ts, pull request 1.4)
  const menu = supportLeadMenu({ chatUnread, reportsBadge, notificationsUnread: unreadCount });
  const current = workspaceOfPage(menu, page);
  return (
    <DashboardShell
      title="Amuwa Support"
      subtitle="Support Team Lead"
      ariaLabel="Support Team Lead navigation"
      groups={toShellGroups(menu)}
      active={current?.id ?? page}
      onSelect={id => go(pageOfNav(menu, id, 'dashboard'))}
      mobileTabs={mobileTabItems(menu, page)}
      searchExtra={searchTabEntries(menu)}
      user={{ name: displayName, role: 'Support Team Lead' }}
      onSignOut={() => void logout()}
      topLeft={
        <div className="hidden lg:block text-sm text-slate-500" title={profile?.email}>
          {profile?.department?.name || 'Support'}
          {teamName ? ` · ${teamName}` : ''}
        </div>
      }
      topActions={
        <>
          <LeaveCenter />
          <NotificationBell />
        </>
      }
      wide
      flush={page === 'chat'}
    >
      {current && current.tabs.length > 1 && page !== 'chat' && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={page} onSelect={id => go(id as SupportLeadPage)} tabs={current.tabs.map(t => ({ id: t.page, label: t.label }))} />
      )}
      {page === 'dashboard' && <TeamLeaderDashboard />}
      {page === 'customers' && <SupportLeadCustomers />}
      {page === 'import' && <ExistingCustomerImport />}
      {page === 'leads' && <SupportTeamLeads />}
      {page === 'delivery' && <DeliveryQueue />}
      {page === 'client-documents' && <ClientDocumentsReview />}
      {page === 'client-calendar' && <ClientActivityManager />}
      {page === 'tasks' && <TeamLeadTasksView />}
      {page === 'performance' && <PerformanceHub mode="TEAM_LEAD" />}
      {page === 'tickets' && <LeadTickets />}
      {page === 'invoices' && <LeadInvoices />}
      {page === 'recharges' && <RechargesPage />}
      {page === 'handovers' && <HandoverBoard role="TEAM_HEAD" />}
      {page === 'chat' && <ChatRoute />}
      {page === 'raise-issue' && <IssuesRoute />}
      {page === 'work-reports' && <ReportsRoute />}
      {page === 'notifications' && <NotificationsPage />}
      {page === 'crocodial' && <CrocodialTeamPanel title="Team Crocodial activity" />}
      {page === 'crocodial-me' && <CrocodialActivityPanel title="My Crocodial activity" showDemos={false} />}
      {page === 'team' && <TeamMemberManagement departmentSlug={profile?.department?.slug || ''} subDept="support" />}
    </DashboardShell>
  );
};
