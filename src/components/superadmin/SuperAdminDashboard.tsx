import React, { Suspense, lazy, useMemo, useState } from 'react';
import { RotateCcw, UserPlus } from 'lucide-react';
import { DemoSetupPage } from '../demo-pipeline/DemoSetupPage';
import { DemoPerformancePage } from '../demo-pipeline/DemoPerformancePage';
import { QuotationsPage } from '../quotations/QuotationsPage';
import { useAuth } from '../../context/AuthContext';
import { useDepartments } from '../../context/DepartmentContext';
import { TeamMemberManagement, type TeamMemberTab } from '../common/TeamMemberManagement';
import { DepartmentGrid } from '../dashboard/DepartmentSelector';
import { DashboardShell, PageTitle } from '../layout/shell';
import { mobileTabItems, pageOfNav, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { SUPER_ADMIN_PAGES, superAdminMenu, type SuperAdminPage } from './superAdminNav';
import { NotificationBell } from '../notifications/NotificationBell';
import { NotificationsPage } from '../notifications/NotificationsPage';
import { ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { useNegotiationPage } from '../quotations/negotiationShared';
import { useOpenReportsRequest } from '../reports/reportEvents';
import { useOpenHrMdReportsRequest } from '../hr/mdReports/hrMdReportEvents';
import { BusinessReports } from '../reports/BusinessReports';
import { DepartmentIncome } from '../reports/DepartmentIncome';
import { IncentiveSetup } from '../income/IncentiveSetup';
import { SalesMotivationSettings } from '../sales-motivation/SalesMotivationSettings';
import { SalesPerformanceSettings } from '../sales-performance/SalesPerformanceSettings';
import { TeamSalesPerformance } from '../sales-performance/TeamSalesPerformance';
import { SalesMotivationBoard } from '../sales-motivation/SalesMotivationBoard';
import { TopPerformersPage } from '../top-performers/TopPerformersPage';
import { ghostBtn, primaryBtn } from '../tasks/head/headParts';
import { CompanyOverview } from './CompanyOverview';
import { SecurityAuditLogs } from './SecurityAuditLogs';
import { LeadWhatsAppSettingsPage } from '../leads/LeadWhatsApp';
import { DemoWhatsAppSettingsPage } from '../demo-pipeline/DemoWhatsApp';
import { LeadTagsPage } from '../leadTags/LeadTagsPage';
import { CrocodialAdminPage } from '../crocodial/CrocodialAdminPage';
import { SupportMapping } from './SupportMapping';
import { EmployeeTransfer } from './EmployeeTransfer';
import { SalesAutomationIntegrations } from './SalesAutomationIntegrations';
import { CrocodialTeamPanel } from '../crocodial/CrocodialTeamPanel';
import { useRememberedPage } from '../../hooks/useRememberedPage';

const ReportPerformance = lazy(() => import('./performance/ReportPerformance'));
const SuperAdminPerformance = lazy(() => import('./performance/SuperAdminPerformance'));
const NotificationHealth = lazy(() => import('../notifications/NotificationHealth'));
const EmailManagement = lazy(() => import('../email/EmailManagement'));
const PackagesAndPrices = lazy(() => import('./PackagesAndPrices').then(m => ({ default: m.PackagesAndPrices })));
const SalaryManagement = lazy(() => import('../payroll/SalaryManagement'));
const WalletAdmin = lazy(() => import('../wallet/WalletAdmin'));
// Dashboard Explorer: loaded only when opened (the preview frame is a separate bundle, loaded only when a preview starts)
const DashboardExplorer = lazy(() => import('../dashboard-explorer/DashboardExplorer'));
const DesignInvoices = lazy(() => import('../design-invoices/DesignInvoices'));
const HrAiStudioReviews = lazy(() => import('./HrAiStudioReviews'));
const AiStudioWorkspace = lazy(() => import('../ai-studio/AiStudioWorkspace').then(m => ({ default: m.AiStudioWorkspace })));

type Page = SuperAdminPage;

/**
 * The Super Admin's dashboard (the only role with a company-wide view). It replaces the old "pick a department" hub:
 *   Overview            the company in one page (figures from the database, see CompanyOverview)
 *   Departments         the department cards: open a department's own panel, lock / unlock, add one (unchanged functions)
 *   Business Reports    the existing company business report
 *   Team Members        Team Member Management in full screen: Add Team Member, Team Members (the directory), Access Control
 *   Incentive Section   create, edit, stop and delete the incentive rules sales staff earn from (20270121000100)
 *   Performance Mgmt.   each department's Team Leads and members, figures and approvals (read only)
 *   Security & Audit    who did what, and what was refused (read-only)
 * Opening a department still uses the existing department panels; their "home" button brings the Super Admin back here.
 */
export const SuperAdminDashboard: React.FC = () => {
  const { user, logout, selectDepartment } = useAuth();
  const { refreshDepartments, departments } = useDepartments();
  const [page, setPage] = useRememberedPage<Page>('super-admin', 'overview', SUPER_ADMIN_PAGES);
  // the header's "Add Team Member" opens Team Member Management on its Add tab
  const [teamTab, setTeamTab] = useState<{ tab: TeamMemberTab; n: number }>({ tab: 'members', n: 0 });
  const openTeam = (tab: TeamMemberTab) => {
    setTeamTab(t => ({ tab, n: t.n + 1 }));
    setPage('team');
  };
  const chatUnread = useChatNavBadge();
  useOpenChatRequest(React.useCallback(() => setPage('chat'), []));
  useOpenReportsRequest(React.useCallback(() => setPage('report-performance'), []));
  const negotiation = useNegotiationPage(page === 'quotations', React.useCallback(() => setPage('quotations'), []));
  useOpenHrMdReportsRequest(React.useCallback(() => setPage('hr-ai-studio-reviews'), []));

  // the approved menu (project 4, superAdminNav.ts): workspaces with tabs and five phone tabs
  const menu = useMemo(() => superAdminMenu({ chatUnread }), [chatUnread]);
  const current = workspaceOfPage(menu, page);
  const select = (next: Page) => {
    // the menu opens Team Members on the directory (the header button opens the Add tab)
    if (next === 'team' && page !== 'team') setTeamTab(t => ({ tab: 'members', n: t.n }));
    setPage(next);
  };

  if (page === 'ai-studio') {
    return (
      <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}>
        <AiStudioWorkspace onExit={() => setPage('overview')} />
      </Suspense>
    );
  }

  return (
    <DashboardShell
      title="Amuwa"
      subtitle="Managing Director"
      reminders="meetings"
      wallet={false}
      ariaLabel="Managing Director navigation"
      groups={toShellGroups(menu)}
      active={current?.id ?? page}
      onSelect={id => select(pageOfNav(menu, id, 'overview') as Page)}
      mobileTabs={mobileTabItems(menu, page)}
      searchExtra={searchTabEntries(menu)}
      user={{ name: user?.name || 'Managing Director', role: 'Managing Director' }}
      onSignOut={() => void logout()}
      wide={page === 'overview' || page === 'payroll' || page === 'sales-performance' || page === 'security' || page === 'reports' || page === 'income' || page === 'incentives' || page === 'top-performers' || page === 'report-performance' || page === 'performance' || page === 'team' || page === 'notification-health' || page === 'email' || page === 'dashboard-explorer'}
      flush={page === 'chat'}
      topActions={
        <>
          {/* on a phone only the icon shows, so the top bar fits the screen */}
          <button type="button" className={`${primaryBtn} !h-10 !px-3 sm:!px-4`} onClick={() => openTeam('add')} aria-label="Add Team Member" title="Add Team Member">
            <UserPlus className="w-4 h-4" aria-hidden="true" /> <span className="hidden sm:inline">Add Team Member</span>
          </button>
          <NotificationBell />
        </>
      }
    >
      {current && current.tabs.length > 1 && page !== 'chat' && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={page} onSelect={id => select(id as Page)}
          tabs={current.tabs.map(t => ({ id: t.page, label: t.label }))} />
      )}
      {page === 'overview' && <CompanyOverview onOpenDepartment={slug => selectDepartment(slug as never)} />}
      {page === 'departments' && (
        <div className="space-y-6">
          <PageTitle
            title="Departments"
            subtitle="Open a department's own panel, lock or unlock access to it, or add a new department."
            actions={
              <button type="button" className={ghostBtn} onClick={() => void refreshDepartments()}>
                <RotateCcw className="w-4 h-4" aria-hidden="true" /> Reload departments
              </button>
            }
          />
          <DepartmentGrid />
        </div>
      )}
      {page === 'support-mapping' && <SupportMapping />}
      {page === 'employee-transfer' && <EmployeeTransfer />}
      {page === 'sales-automation' && <SalesAutomationIntegrations />}
      {page === 'sales-motivation' && <SalesMotivationSettings />}
      {page === 'sales-motivation-board' && <SalesMotivationBoard />}
      {page === 'sales-performance' && <TeamSalesPerformance />}
      {page === 'sales-performance-settings' && <SalesPerformanceSettings />}
      {page === 'team' && <TeamMemberManagement initialTab={teamTab.tab} openRequest={teamTab.n} />}
      {page === 'income' && <DepartmentIncome />}
      {page === 'demo-setup' && <DemoSetupPage manage />}
      {page === 'demo-performance' && <DemoPerformancePage showGap />}
      {page === 'quotations' && <QuotationsPage key={negotiation.key} canApprove negotiationFor={negotiation.negotiationFor} />}
      {page === 'packages' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><PackagesAndPrices /></Suspense>}
      {page === 'incentives' && <IncentiveSetup />}
      {page === 'payroll' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><SalaryManagement overview /></Suspense>}
      {page === 'wallet-admin' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><WalletAdmin /></Suspense>}
      {page === 'top-performers' && <TopPerformersPage mode="COMPANY" />}
      {page === 'report-performance' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><ReportPerformance /></Suspense>}
      {page === 'performance' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><SuperAdminPerformance /></Suspense>}
      {page === 'reports' && <BusinessReports />}
      {page === 'security' && <SecurityAuditLogs />}
      {page === 'lead-tags' && <LeadTagsPage departments={departments.flatMap(d => (d.dbId ? [{ id: d.dbId, name: d.name }] : []))} canCompanyWide />}
      {page === 'lead-whatsapp' && <LeadWhatsAppSettingsPage />}
      {page === 'demo-whatsapp' && <DemoWhatsAppSettingsPage />}
      {page === 'crocodial' && <CrocodialAdminPage userId={user?.id} />}
      {page === 'crocodial-activity' && <CrocodialTeamPanel />}
      {page === 'chat' && <ChatRoute />}
      {page === 'notifications' && <NotificationsPage />}
      {page === 'design-invoices' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><DesignInvoices /></Suspense>}
      {page === 'hr-ai-studio-reviews' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><HrAiStudioReviews /></Suspense>}
      {page === 'email' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><EmailManagement /></Suspense>}
      {page === 'dashboard-explorer' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><DashboardExplorer /></Suspense>}
      {page === 'notification-health' && <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><NotificationHealth /></Suspense>}
    </DashboardShell>
  );
};
