import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNotifications } from '../../context/NotificationContext';
import { DashboardShell } from '../layout/shell';
import { mobileTabItems, pageFromPath, pageOfNav, pathOfPage, resolvePage, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { supportMemberMenu, type SupportMemberSection } from './supportNav';
import { NotificationBell } from '../notifications/NotificationBell';
import { ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { useOpenWorkUpdateRequest } from '../tasks/workUpdateEvents';
import { IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { navigateTo } from '../../utils/router';
import { useWorkTasks } from '../../lib/workTasks';
import { useSupportInvoices, useTickets } from '../../lib/support';
import { LeaveCenter } from '../leave/LeaveCenter';
import { PipelineWorkspace, type PipelineSection } from '../team-member/pipeline/PipelineWorkspace';
import { usePipelineCounts } from '../team-member/pipeline/shared';
import { toast } from '../feedback/AppFeedback';
import { CustomerProfile, CustomersPage } from './CustomersPage';
import { lazyPage } from '../../lib/lazyPage';
// Pages opened from the menu: their code is downloaded when the page is first opened, not with the dashboard (src/lib/lazyPage.tsx).
const TasksPage = lazyPage(() => import('./TasksPage'), 'TasksPage');
const AddCustomerPage = lazyPage(() => import('./AddCustomerPage'), 'AddCustomerPage');
const TicketsWithDesk = lazyPage(() => import('./DeskTickets'), 'TicketsWithDesk');
const InvoicesPage = lazyPage(() => import('./InvoicesPage'), 'InvoicesPage');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const HandoverBoard = lazyPage(() => import('../handover/HandoverBoard'), 'HandoverBoard');
const CrocodialWorkspacePage = lazyPage(() => import('../business-associate/CrocodialWorkspacePage'), 'CrocodialWorkspacePage');
const DeliveryQueue = lazyPage(() => import('../delivery/DeliveryQueue'), 'DeliveryQueue');
const ClientDocumentsReview = lazyPage(() => import('../client-portal/ClientDocumentsReview'), 'ClientDocumentsReview');
const ClientActivityManager = lazyPage(() => import('../client-portal/ClientActivityManager'), 'ClientActivityManager');
const ExistingCustomerImport = lazyPage(() => import('../support/ExistingCustomerImport'), 'ExistingCustomerImport');
const RechargesPage = lazyPage(() => import('../recharges/RechargesPage'), 'RechargesPage');

export type SupportPage = SupportMemberSection;

const PIPELINE_PAGES: readonly string[] = ['leads', 'potential', 'onboarding', 'part-payments'];

export const SUPPORT_BASE = (userId: string) => `/support-member/dashboard/${userId}`;

const MENU = supportMemberMenu();
/** The page an address names (workspace and tab; every old one-segment address still works). */
export function parseSupportPage(path: string): SupportPage {
  return pageFromPath(MENU, path.replace(/\/+$/, '').split('/').slice(4).filter(Boolean), 'customers');
}

/** My Leads and its stages for a Support member: the Sales pipeline, with only their own records and no inbound enquiries. */
const SupportPipelinePage: React.FC<{ section: PipelineSection; onNavigate: (s: PipelineSection) => void }> = ({ section, onNavigate }) => {
  const { counts } = usePipelineCounts();
  return <PipelineWorkspace section={section} counts={counts} ownOnly onNavigate={onNavigate} />;
};

/**
 * Support Team Member dashboard: only for team members of a Support team
 * (not Sales, not Technical Consultants). Every page reads and writes the CRM
 * database; the team lead and department head see the same records.
 */
export const SupportMemberDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const { unreadCount } = useNotifications();
  const chatUnread = useChatNavBadge();
  const reportsBadge = useReportsBadge();
  const userId = user?.id || profile?.id || '';
  const [page, setPage] = useState<SupportPage>(() => parseSupportPage(window.location.pathname));
  const [profileId, setProfileId] = useState<string | null>(null);

  const tickets = useTickets();
  const tasks = useWorkTasks();
  const invoices = useSupportInvoices();

  useEffect(() => {
    const onPop = () => setPage(parseSupportPage(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useOpenChatRequest(React.useCallback(() => { setProfileId(null); setPage('chat'); }, []));
  useOpenIssuesRequest(React.useCallback(() => { setProfileId(null); setPage('raise-issue'); }, []));
  useOpenReportsRequest(React.useCallback(() => { setProfileId(null); setPage('work-reports'); }, []));
  useOpenWorkUpdateRequest(React.useCallback(() => { setProfileId(null); setPage('tasks'); }, []));

  const go = (next: SupportPage) => {
    const page = resolvePage(MENU, next, 'customers');
    setProfileId(null);
    setPage(page);
    const path = pathOfPage(MENU, page);
    navigateTo(path ? `${SUPPORT_BASE(userId)}/${path}` : SUPPORT_BASE(userId));
  };
  const openCustomer = (id: string) => {
    setProfileId(id);
    window.scrollTo({ top: 0 });
  };

  const displayName = profile?.fullName || user?.name || 'Support Team Member';
  const teamName = profile?.team?.name;

  // the menu: workspaces with tabs and five phone tabs (supportNav.ts, pull request 1.4)
  const menu = supportMemberMenu({ chatUnread, reportsBadge, notificationsUnread: unreadCount });
  const current = workspaceOfPage(menu, page);

  return (
    <DashboardShell
      title="Amuwa Support"
      subtitle="Support Team Member"
      ariaLabel="Support navigation"
      groups={toShellGroups(menu)}
      active={profileId ? '' : current?.id ?? page}
      onSelect={id => go(pageOfNav(menu, id, 'customers'))}
      mobileTabs={mobileTabItems(menu, page)}
      searchExtra={searchTabEntries(menu)}
      user={{ name: displayName, role: 'Support Team Member' }}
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
      flush={page === 'chat' && !profileId}
    >
      {!profileId && current && current.tabs.length > 1 && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={page} onSelect={id => go(id as SupportPage)} tabs={current.tabs.map(t => ({ id: t.page, label: t.label }))} />
      )}
      {profileId ? (
        <CustomerProfile
          customerId={profileId}
          tickets={tickets}
          tasks={tasks}
          invoices={invoices.invoices}
          people={tasks.people}
          onBack={() => setProfileId(null)}
        />
      ) : page === 'customers' ? (
        <CustomersPage mode="member" tickets={tickets} tasks={tasks} onOpenCustomer={openCustomer} onAddCustomer={() => go('add-customer')} />
      ) : PIPELINE_PAGES.includes(page) ? (
        <SupportPipelinePage section={page as PipelineSection} onNavigate={section => go(section)} />
      ) : page === 'delivery' ? (
        <DeliveryQueue />
      ) : page === 'client-documents' ? (
        <ClientDocumentsReview />
      ) : page === 'client-calendar' ? (
        <ClientActivityManager />
      ) : page === 'my-clients' ? (
        <HandoverBoard role="TEAM_MEMBER" onHome={() => go('customers')} />
      ) : page === 'tasks' ? (
        <TasksPage tasks={tasks} onOpenCustomer={openCustomer} />
      ) : page === 'import' ? (
        <ExistingCustomerImport onDone={() => go('customers')} />
      ) : page === 'add-customer' ? (
        <AddCustomerPage
          people={tasks.people}
          onCancel={() => go('customers')}
          onCreated={name => {
            go('customers');
            toast.success(`Customer added successfully: ${name} is now one of your customers.`);
          }}
        />
      ) : page === 'tickets' ? (
        <TicketsWithDesk mode="member" data={tickets} people={tasks.people} teams={tasks.teams} onOpenCustomer={openCustomer} />
      ) : page === 'chat' ? (
        <ChatRoute />
      ) : page === 'raise-issue' ? (
        <IssuesRoute />
      ) : page === 'recharges' ? (
        <RechargesPage />
      ) : page === 'work-reports' ? (
        <ReportsRoute />
      ) : page === 'notifications' ? (
        <NotificationsPage />
      ) : page === 'crocodial-calls' || page === 'crocodial-leads' ? (
        <CrocodialWorkspacePage tab={page === 'crocodial-calls' ? 'calls' : 'leads'} showDemos={false} />
      ) : (
        <InvoicesPage data={invoices} onOpenCustomer={openCustomer} />
      )}
    </DashboardShell>
  );
};
