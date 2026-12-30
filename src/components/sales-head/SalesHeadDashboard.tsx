import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { navigateTo } from '../../utils/router';
import { DashboardShell } from '../layout/shell';
import { salesHeadMenu } from './salesHeadNav';
import { mobileTabItems, pageOfNav, resolvePage, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { LeaveCenter } from '../leave/LeaveCenter';
import { NotificationBell } from '../notifications/NotificationBell';
import { ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { useNegotiationPage } from '../quotations/negotiationShared';
import { IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { SalesOverview } from './SalesOverview';
import { employeesApi } from '../../lib/api/endpoints';
import { WorkUpdatesPanel, useWorkUpdateCounts } from '../tasks/WorkUpdates';
import { useOpenWorkUpdateRequest } from '../tasks/workUpdateEvents';
import { PipelineWorkspace, type PipelineSection } from '../team-member/pipeline/PipelineWorkspace';
import { LeadsWithFollowUps } from '../team-member/pipeline/LeadsWithFollowUps';
import { usePipelineCounts } from '../team-member/pipeline/shared';

import { ceoLeadTagDepartments } from '../leadTags/ceoDepartments';
import { HeadAssign } from '../tasks/head/HeadAssign';
import { useWorkTasks } from '../../lib/workTasks';
import { PATHS, SALES_HEAD_BASE, parseSalesHeadPage, parseSalesHeadPerson, type SalesHeadNavigate, type SalesHeadPage } from './salesHeadPaths';
import { CrocodialTeamPanel, useCrocodialNav } from '../crocodial/CrocodialTeamPanel';
import { OperationsDashboard } from '../operations/OperationsDashboard';
import { lazyPage } from '../../lib/lazyPage';
// Pages opened from the menu: their code is downloaded when the page is first opened, not with the dashboard (src/lib/lazyPage.tsx).
const MyReviews = lazyPage(() => import('../hr/reviews/MyReviews'), 'MyReviews');
const TelecallerPerformance = lazyPage(() => import('../hr/performance/TelecallerPerformance'), 'TelecallerPerformance');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const ClientNotices = lazyPage(() => import('../notices/ClientNotices'), 'ClientNotices');
const TeamMemberManagement = lazyPage(() => import('../common/TeamMemberManagement'), 'TeamMemberManagement');
const LeadWhatsAppSettingsPage = lazyPage(() => import('../leads/LeadWhatsApp'), 'LeadWhatsAppSettingsPage');
const DemoWhatsAppSettingsPage = lazyPage(() => import('../demo-pipeline/DemoWhatsApp'), 'DemoWhatsAppSettingsPage');
const LeadList = lazyPage(() => import('./LeadList'), 'LeadList');
const OhDepartmentLeads = lazyPage(() => import('./OhLeadsPage'), 'OhDepartmentLeads');
const OhMyLeads = lazyPage(() => import('./OhLeadsPage'), 'OhMyLeads');
const LeadAssign = lazyPage(() => import('./LeadAssign'), 'LeadAssign');
const SalesDailyTasks = lazyPage(() => import('./SalesDailyTasks'), 'SalesDailyTasks');
const SalesPerformance = lazyPage(() => import('./SalesPerformance'), 'SalesPerformance');
const TopPerformersPage = lazyPage(() => import('../top-performers/TopPerformersPage'), 'TopPerformersPage');
const SalesMotivationBoard = lazyPage(() => import('../sales-motivation/SalesMotivationBoard'), 'SalesMotivationBoard');
const TeamSalesPerformance = lazyPage(() => import('../sales-performance/TeamSalesPerformance'), 'TeamSalesPerformance');
const SalesIncomePage = lazyPage(() => import('./SalesIncomePage'), 'SalesIncomePage');
const DemoSetupPage = lazyPage(() => import('../demo-pipeline/DemoSetupPage'), 'DemoSetupPage');
const DemoPerformancePage = lazyPage(() => import('../demo-pipeline/DemoPerformancePage'), 'DemoPerformancePage');
const QuotationsPage = lazyPage(() => import('../quotations/QuotationsPage'), 'QuotationsPage');
const SalesReports = lazyPage(() => import('./SalesReports'), 'SalesReports');
const ContactSheets = lazyPage(() => import('../telecaller/ContactSheets'), 'ContactSheets');
const ServicePrices = lazyPage(() => import('../business-associate/ServicePrices'), 'ServicePrices');
const UnifiedSupervisionPage = lazyPage(() => import('../operations/UnifiedSupervisionPage'), 'UnifiedSupervisionPage');
const ActiveFieldVisits = lazyPage(() => import('../field-visit/ActiveFieldVisits'), 'ActiveFieldVisits');
const FieldVisitLeadQueuePage = lazyPage(() => import('../field-visit/FieldVisitLeadQueue'), 'FieldVisitLeadQueuePage');
const LeadTagsPage = lazyPage(() => import('../leadTags/LeadTagsPage'), 'LeadTagsPage');
const OpenWalletInstead = lazyPage(() => import('../wallet/OpenWalletInstead'), 'OpenWalletInstead');
const IncentiveSetup = lazyPage(() => import('../income/IncentiveSetup'), 'IncentiveSetup');
const PerformanceHub = lazyPage(() => import('../performance/PerformanceHub'), 'PerformanceHub');
const SalesRoleListPage = lazyPage(() => import('./roles/SalesRoleSection'), 'SalesRoleListPage');
const SalesRolePersonPage = lazyPage(() => import('./roles/SalesRoleSection'), 'SalesRolePersonPage');
const CrocodialActivityPanel = lazyPage(() => import('../crocodial/CrocodialActivity'), 'CrocodialActivityPanel');
const CrocodialLeadsPanel = lazyPage(() => import('../crocodial/CrocodialLeads'), 'CrocodialLeadsPanel');
const CrocodialAdminPage = lazyPage(() => import('../crocodial/CrocodialAdminPage'), 'CrocodialAdminPage');
export { SALES_HEAD_BASE, parseSalesHeadPage };
export type { SalesHeadNavigate, SalesHeadPage };

const MY_SECTION: Record<'my-leads' | 'my-potential' | 'my-onboarding' | 'my-part-payments', PipelineSection> = {
  'my-leads': 'leads', 'my-potential': 'potential', 'my-onboarding': 'onboarding', 'my-part-payments': 'part-payments'
};
const MY_PAGE: Record<PipelineSection, SalesHeadPage> = { leads: 'my-leads', potential: 'my-potential', onboarding: 'my-onboarding', 'part-payments': 'my-part-payments' };

/**
 * The Sales Department Head dashboard: its own navigation, and every page reads the Sales teams of the department only (the database
 * enforces it). It shares the CRM's design pieces with the other dashboards; the Support Department Head keeps the shared Department Head
 * dashboard and its data.
 */
/** Assign Task: the same page the other Department Heads use (the tasks are loaded only when it opens). */
const SalesHeadAssign: React.FC = () => { const data = useWorkTasks(); return <HeadAssign data={data} />; };

export const SalesHeadDashboard: React.FC = () => {
  const { user, profile, logout, scopes } = useAuth();
  const userId = user?.id || profile?.id || '';
  // a Sales Operations Head oversees several departments: its own overview is the home page of this dashboard
  const operationsHead = !!profile?.isOperationsHead;
  const home: SalesHeadPage = operationsHead ? 'operations' : 'overview';
  const [page, setPage] = useState<SalesHeadPage>(() => parseSalesHeadPage(window.location.pathname, home));
  // the person whose full-page dashboard is open in a role-wise section (".../telecallers/<id>"), from the address so it can be bookmarked
  const [personId, setPersonId] = useState<string | null>(() => parseSalesHeadPerson(window.location.pathname));
  // a filter the page being opened should start with (the Overview cards link to the Lead List)
  const [intent, setIntent] = useState<{ filter?: string; n: number }>({ n: 0 });
  const chatUnread = useChatNavBadge();
  const reportsBadge = useReportsBadge();
  // reloaded when the active department changes (a CEO / multi-department head)
  const crocodial = useCrocodialNav(profile?.departmentId ?? null);
  const { counts: pipelineCounts } = usePipelineCounts();
  // International / Reseller: the supervision page is offered only when the database says this person supervises a unified department
  const [unifiedDepartments, setUnifiedDepartments] = useState(false);
  useEffect(() => {
    if (!operationsHead) return;
    let live = true;
    employeesApi.unifiedSupervision({ section: 'TEAM' }).then(d => { if (live) setUnifiedDepartments(d.departments.length > 0); }, () => { if (live) setUnifiedDepartments(false); });
    return () => { live = false; };
  }, [operationsHead, userId]);

  useEffect(() => {
    const onPop = () => { setPage(parseSalesHeadPage(window.location.pathname, home)); setPersonId(parseSalesHeadPerson(window.location.pathname)); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [home]);

  const go: SalesHeadNavigate = (next, options) => {
    setIntent(i => ({ ...options, n: i.n + 1 }));
    setPage(next);
    setPersonId(null);
    // the bare address is the home page; the Overview of an Operations Head therefore has its own address
    const seg = next === 'overview' && operationsHead ? 'overview' : PATHS[next];
    navigateTo(seg ? `${SALES_HEAD_BASE(userId)}/${seg}` : SALES_HEAD_BASE(userId));
  };
  const openPerson = (list: 'telecallers' | 'business-associates', id: string) => {
    setPage(list);
    setPersonId(id);
    navigateTo(`${SALES_HEAD_BASE(userId)}/${PATHS[list]}/${id}`);
  };
  useOpenChatRequest(React.useCallback(() => go('chat'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenIssuesRequest(React.useCallback(() => go('raise-issue'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenReportsRequest(React.useCallback(() => go('work-reports'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenWorkUpdateRequest(React.useCallback(() => go('work-updates'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  const negotiation = useNegotiationPage(page === 'quotations', React.useCallback(() => go('quotations'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  const updateCounts = useWorkUpdateCounts();

  // the menu: workspaces with tabs and five phone tabs (salesHeadNav.ts); every page keeps its own address (salesHeadPaths.ts)
  const menu = useMemo(
    () => salesHeadMenu({
      operationsHead, unifiedDepartments, crocodialSelf: crocodial.self, crocodialTeam: crocodial.team, pendingUpdates: updateCounts?.pending || 0,
      reportsBadge, chatUnread
    }),
    [chatUnread, operationsHead, unifiedDepartments, reportsBadge, crocodial.self, crocodial.team, updateCounts?.pending]
  );
  const groups = toShellGroups(menu);
  // a page that is not a tab of its own (Lead Assign is Import leads now) belongs to the workspace of the page it became
  const current = workspaceOfPage(menu, resolvePage(menu, page, home));

  const roleName = operationsHead ? 'Sales CEO' : 'Sales Department Head';
  const displayName = profile?.fullName || user?.name || roleName;
  const deptName = profile?.department?.name || 'Sales';

  return (
    <DashboardShell
      title="Amuwa"
      subtitle={`${deptName} · Sales`}
      ariaLabel={`${roleName} navigation`}
      groups={groups}
      active={current?.id ?? page}
      onSelect={id => go(pageOfNav(menu, id, home))}
      mobileTabs={mobileTabItems(menu, resolvePage(menu, page, home))}
      searchExtra={searchTabEntries(menu)}
      user={{ name: displayName, role: roleName }}
      onSignOut={() => void logout()}
      flush={page === 'chat'}
      topLeft={
        <div className="hidden lg:flex items-center gap-2 text-sm text-slate-500" title={profile?.email}>
          <ClipboardList className="w-4 h-4" aria-hidden="true" /> {roleName} · {deptName}
        </div>
      }
      topActions={
        <>
          <LeaveCenter />
          <NotificationBell />
        </>
      }
      wide
    >
      {current && current.tabs.length > 1 && page !== 'chat' && (
        <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={resolvePage(menu, page, home)} onSelect={id => go(id as SalesHeadPage)}
          tabs={current.tabs.map(t => ({ id: t.page, label: t.label, badge: t.page === 'work-updates' ? updateCounts?.pending || undefined : undefined }))} />
      )}
      {page === 'operations' && operationsHead && <OperationsDashboard />}
      {page === 'unified-supervision' && operationsHead && <UnifiedSupervisionPage />}
      {page === 'overview' && <SalesOverview go={go} />}
      {page === 'leads-list' && <LeadsWithFollowUps key={intent.n}>{operationsHead
        ? <OhDepartmentLeads initialFilter={intent.filter} go={go} onBack={intent.filter ? () => go(home) : undefined} />
        : <LeadList initialFilter={intent.filter} go={go} onBack={intent.filter ? () => go(home) : undefined} />}</LeadsWithFollowUps>}
      {page === 'leads-assign' && <LeadAssign />}
      {page === 'sheet-upload' && <LeadAssign title="Sheet Upload" />}
      {(page === 'my-leads' || page === 'my-potential' || page === 'my-onboarding' || page === 'my-part-payments') && (
        operationsHead && page === 'my-leads'
          ? <OhMyLeads section="leads" counts={pipelineCounts} resetKey={intent.n} onNavigate={s => go(MY_PAGE[s])} go={go} />
          : <PipelineWorkspace section={MY_SECTION[page]} counts={pipelineCounts} ownOnly resetKey={intent.n} onNavigate={s => go(MY_PAGE[s])} />
      )}
      {page === 'tasks' && <SalesDailyTasks key={intent.n} initialFilter={intent.filter} />}
      {page === 'work-updates' && <WorkUpdatesPanel />}
      {page === 'field-visit-leads' && <FieldVisitLeadQueuePage />}
      {page === 'field-tracking' && <ActiveFieldVisits audience="manager" />}
      {page === 'assign-task' && <SalesHeadAssign />}
      {page === 'performance' && <PerformanceHub mode="DEPARTMENT_HEAD" existing={{ label: 'Sales Performance', node: <SalesPerformance /> }} />}
      {page === 'telecallers' && (personId
        ? <SalesRolePersonPage key={personId} role="TELECALLER" id={personId} onBack={() => go('telecallers')} />
        : <SalesRoleListPage role="TELECALLER" onOpen={id => openPerson('telecallers', id)} />)}
      {page === 'business-associates' && (personId
        ? <SalesRolePersonPage key={personId} role="BUSINESS_ASSOCIATE" id={personId} onBack={() => go('business-associates')} />
        : <SalesRoleListPage role="BUSINESS_ASSOCIATE" onOpen={id => openPerson('business-associates', id)} />)}
      {page === 'top-performers' && <TopPerformersPage mode={operationsHead ? 'COMPANY' : 'DEPARTMENT_HEAD'} />}
      {page === 'income' && <SalesIncomePage />}
      {page === 'demo-setup' && <DemoSetupPage manage />}
      {page === 'demo-performance' && <DemoPerformancePage showGap={operationsHead} />}
      {page === 'quotations' && <QuotationsPage key={negotiation.key} canApprove={operationsHead} negotiationFor={negotiation.negotiationFor} />}
      {page === 'my-income' && <OpenWalletInstead />}
      {page === 'incentive-setup' && <IncentiveSetup />}
      {page === 'reports' && <SalesReports />}
      {page === 'work-reports' && <ReportsRoute />}
      {page === 'telecaller-sheets' && <ContactSheets />}
      {page === 'service-prices' && <ServicePrices />}
      {page === 'lead-tags' && operationsHead && <LeadTagsPage departments={ceoLeadTagDepartments(scopes?.departments)} canCompanyWide={false} />}
      {page === 'lead-whatsapp' && <LeadWhatsAppSettingsPage />}
      {page === 'demo-whatsapp' && <DemoWhatsAppSettingsPage />}
      {page === 'crocodial' && <CrocodialTeamPanel title={operationsHead ? 'Crocodial Overview — My Sales Departments' : 'Department Crocodial Activity'} />}
      {page === 'crocodial-me' && <CrocodialActivityPanel title="My Crocodial Activity" showDemos={false} />}
      {page === 'crocodial-setup' && operationsHead && <CrocodialAdminPage scope="CEO" userId={user?.id} />}
      {page === 'crocodial-leads' && <CrocodialLeadsPanel title="My Crocodial Leads" hideWhenOff={false} />}
      {page === 'notices' && <ClientNotices />}
      {page === 'employee-reviews' && <MyReviews showSummary={!!profile?.isOperationsHead} />}
      {page === 'telecaller-performance' && <TelecallerPerformance />}
      {page === 'motivation-board' && <SalesMotivationBoard />}
      {page === 'sales-performance' && <TeamSalesPerformance />}
      {page === 'team' && <TeamMemberManagement departmentSlug={profile?.department?.slug || ''} subDept="sales" />}
      {page === 'chat' && <ChatRoute />}
      {page === 'raise-issue' && <IssuesRoute />}
      {page === 'notifications' && <NotificationsPage />}
    </DashboardShell>
  );
};
