import React, { useEffect, useMemo, useState } from 'react';
import { SALES_EXECUTIVE_LABEL, SALES_ROLE_DEFINITIONS, type FieldVisitFilter } from '../../../shared/contracts';
import { useAuth } from '../../context/AuthContext';
import { navigateTo } from '../../utils/router';
import { lazyPage } from '../../lib/lazyPage';
import { DashboardShell } from '../layout/shell';
import { mobileTabItems, pageFromPath, pageOfNav, pathOfPage, resolvePage, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage, type RoleMenu } from '../layout/roleNav';
import type { WorkspaceId } from '../layout/workspaces';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { LeaveCenter } from '../leave/LeaveCenter';
import { useOpenNotificationCenterRequest } from '../notifications/notificationCenterEvents';
import { NotificationBell } from '../notifications/NotificationBell';
import { ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { takePendingNegotiation, useOpenNegotiationRequest } from '../quotations/negotiationShared';
import { useOpenChatRequest } from '../chat/chatEvents';
import { IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { FIELD_VISIT_SEGMENT, FieldVisitWorkspace, fieldVisitFilterOfPage, isFieldVisitPage, type FieldVisitPage } from '../field-visit/FieldVisitWorkspace';
import { usePipelineCounts } from '../team-member/pipeline/shared';
import { MemberSections, useMemberWorkspace, type MemberSection } from '../team-member/MemberSections';
import { OpenWalletInstead } from '../wallet/OpenWalletInstead';
import { HomePage } from './HomePage';
import { useOpenSyncRequest } from './syncEvents';
import { baMenu, type BaSection } from './baNav';
import { useBaMetrics } from './baMetrics';
import { DemoGoogleBanner, useMyGoogleCalendar } from '../demo-pipeline/DemoMeetLink';

// pages are downloaded when first opened (Home and the menu come with the dashboard): the phone-heavy dashboard opens faster
const QuickLeadForm = lazyPage(() => import('../field-visit/QuickLeadForm'), 'QuickLeadForm');
const PipelineWorkspace = lazyPage(() => import('../team-member/pipeline/PipelineWorkspace'), 'PipelineWorkspace');
const TasksPage = lazyPage(() => import('./TasksPage'), 'TasksPage');
const QuotationPage = lazyPage(() => import('./QuotationPage'), 'QuotationPage');
const DemoSchedulePage = lazyPage(() => import('./DemoSchedulePage'), 'DemoSchedulePage');
const AssignedLeadsPage = lazyPage(() => import('./AssignedLeadsPage'), 'AssignedLeadsPage');
const ScopePage = lazyPage(() => import('./ScopePage'), 'ScopePage');
const DigitalProfilePage = lazyPage(() => import('./DigitalProfilePage'), 'DigitalProfilePage');
const ResearchWorkspacePage = lazyPage(() => import('./ResearchWorkspacePage'), 'ResearchWorkspacePage');
const SubscriptionsPage = lazyPage(() => import('./SubscriptionsPage'), 'SubscriptionsPage');
const DemoSetupPage = lazyPage(() => import('../demo-pipeline/DemoSetupPage'), 'DemoSetupPage');
const QuotationsPage = lazyPage(() => import('../quotations/QuotationsPage'), 'QuotationsPage');
const ProposalsPage = lazyPage(() => import('../quotations/ProposalsPage'), 'ProposalsPage');
const CrocodialWorkspacePage = lazyPage(() => import('./CrocodialWorkspacePage'), 'CrocodialWorkspacePage');
const MyAvailabilityPage = lazyPage(() => import('./MyAvailabilityPage'), 'MyAvailabilityPage');
const MyAppointmentsPage = lazyPage(() => import('../demo-pipeline/MyAppointmentsPage'), 'MyAppointmentsPage');
const DemoBoardPage = lazyPage(() => import('./DemoBoardPage'), 'DemoBoardPage');
const MySalesPerformance = lazyPage(() => import('../sales-performance/MySalesPerformance'), 'MySalesPerformance');
const MeetingNotesPage = lazyPage(() => import('./MeetingNotesPage'), 'MeetingNotesPage');
const AssignedClientsCallsPanel = lazyPage(() => import('./AssignedClientsCallsPanel'), 'AssignedClientsCallsPanel');

/** The pages other pages' buttons open (kept from before the redesign; old ids resolve through the menu's aliases). */
export type BaPage = 'home' | 'tasks' | 'leads' | 'quotation' | 'demos' | 'scope' | 'assigned-leads' | 'demo-management' | 'digital-profile' | 'research';
/** Where a button sends the Business Associate: a page, and optionally the client (and document) to open there. */
export interface BaTarget { filter?: string; contactId?: string; quotationId?: string; negotiationFor?: string; scopeId?: string; stage?: string; addLead?: boolean; newDemo?: boolean }
export type BaNavigate = (page: BaPage, target?: BaTarget) => void;

/** The member page (shared with the Team Member dashboard) behind a menu entry. */
const MEMBER_SECTION: Partial<Record<BaSection, MemberSection>> = {
  customers: 'customers', 'follow-ups': 'tasks', 'work-tasks': 'work-tasks', calendar: 'calendar', invoices: 'invoices', delivery: 'delivery',
  settings: 'settings', notifications: 'notifications'
};

export const BA_BASE = (userId: string) => `/business-associate/dashboard/${userId}`;
const segmentsOf = (path: string) => path.replace(/\/+$/, '').split('/').slice(4).filter(Boolean);

/** The page an address names, and the lead-list filter an old field-visit address meant (those lists are Overview's filters now). */
export function parseBaPage(path: string, menu: RoleMenu<BaSection>): { page: BaSection; fvFilter?: FieldVisitFilter } {
  const segs = segmentsOf(path);
  const old = (Object.keys(FIELD_VISIT_SEGMENT) as FieldVisitPage[]).find(p => FIELD_VISIT_SEGMENT[p] === segs[0]);
  return { page: pageFromPath(menu, segs, 'home'), fvFilter: old ? fieldVisitFilterOfPage(old) : undefined };
}

/**
 * The one dashboard of the Sales team: a Business Associate and a Sales Executive (a Sales Team Member with no other Sales role) work here.
 * The menu is baNav.ts (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md): workspaces with tabs, five phone tabs, an
 * address for every page. Only Business Associates give demos; a Sales Executive sees Demos only once they have held a hand-over.
 */
export const BusinessAssociateDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const userId = user?.id || profile?.id || '';
  const isBA = profile?.salesSubRole === 'BUSINESS_ASSOCIATE';
  // a Business Associate's online demos get their Meet link from their own Google Calendar: say so when it is not connected
  const google = useMyGoogleCalendar(isBA);
  // a Sales Executive's Demos entry depends on whether they have ever held a hand-over: one request, shared with Home
  const metrics = useBaMetrics(userId, !isBA, 10_000);
  const metricsKnown = isBA || metrics !== null;
  const showDemos = isBA || (metrics?.totalAssignedLeads ?? 0) > 0;
  const menu = useMemo(() => baMenu({ businessAssociate: isBA, showDemos }), [isBA, showDemos]);
  // until a Sales Executive's figures arrive, an address inside Demos is kept (not thrown to Home): it is read with the full menu
  const fullMenu = useMemo(() => baMenu({ businessAssociate: isBA, showDemos: true }), [isBA]);

  const [state, setState] = useState<{ page: BaSection; fvFilter?: FieldVisitFilter }>(() => parseBaPage(window.location.pathname, fullMenu));
  const [target, setTarget] = useState<BaTarget & { n: number }>({ n: 0 });
  const page = state.page;

  useEffect(() => {
    const onPop = () => setState(parseBaPage(window.location.pathname, metricsKnown ? menu : fullMenu));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [menu, fullMenu, metricsKnown]);
  // once it is known that this person has no hand-over, the address is read again with their menu: /demos is their Appointo (My
  // appointments, Appointo V1); a Business Associate page inside it opens Home
  useEffect(() => {
    if (!metricsKnown) return;
    if (resolvePage(menu, page, 'home') === page) return;
    const p = parseBaPage(window.location.pathname, menu).page;
    const path = pathOfPage(menu, p);
    setState({ page: p });
    navigateTo(path && p !== 'home' ? `${BA_BASE(userId)}/${path}` : BA_BASE(userId));
  }, [metricsKnown, menu]); // eslint-disable-line react-hooks/exhaustive-deps

  const { counts: pipelineCounts } = usePipelineCounts();
  const workspace = useMemberWorkspace(userId);
  const chatUnread = useChatNavBadge();
  const reportsBadge = useReportsBadge();

  /** Opens a page by its id (or an old page id): what tabs, other pages' buttons and notifications use. */
  const open = (id: string, t?: BaTarget) => {
    const next = resolvePage(menu, id, 'home');
    setTarget(prev => ({ ...t, n: prev.n + 1 }));
    const path = pathOfPage(menu, next);
    navigateTo(path ? `${BA_BASE(userId)}/${path}` : BA_BASE(userId));
    // after navigateTo: it fires popstate at once, whose handler reads the address (which has no filter); this keeps the filter asked for
    setState({ page: next, fvFilter: fieldVisitFilterOfPage(id) });
  };
  /**
   * What the menu, the phone tabs and search choose: a workspace id opens its first tab (a workspace and a page can share a name: the Demos
   * workspace and its Scheduled page are both "demos"); a phone tab may name its page; search's tab entries are marked "page:".
   */
  const openNav = (id: string) => open(pageOfNav(menu, id, 'home'));
  const go: BaNavigate = (next, t) => open(next, t);
  useOpenIssuesRequest(React.useCallback(() => open('raise-issue'), [userId, menu])); // eslint-disable-line react-hooks/exhaustive-deps
  // a tapped Sales Motivation push opens the Notification Center (stage 6)
  useOpenNotificationCenterRequest(React.useCallback(() => open('notifications'), [userId, menu])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenChatRequest(React.useCallback(() => open('chat'), [userId, menu])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenReportsRequest(React.useCallback(() => open('work-reports'), [userId, menu])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenSyncRequest('ba', React.useCallback(d => open(d.page === 'demo-management' ? 'demo-management' : 'assigned-leads', { contactId: d.contactId }), [userId, menu])); // eslint-disable-line react-hooks/exhaustive-deps

  useOpenNegotiationRequest(React.useCallback(() => open(isBA ? 'quotation' : 'quotations', { negotiationFor: takePendingNegotiation() ?? undefined }), [userId, menu, isBA])); // eslint-disable-line react-hooks/exhaustive-deps

  const roleLabel = isBA ? SALES_ROLE_DEFINITIONS.BUSINESS_ASSOCIATE.label : SALES_EXECUTIVE_LABEL;
  const displayName = profile?.fullName || user?.name || roleLabel;
  const badges: Partial<Record<WorkspaceId, number>> = { chat: chatUnread, 'daily-reports': reportsBadge };
  const groups = toShellGroups(menu).map(g => ({ ...g, items: g.items.map(i => ({ ...i, badge: badges[i.id as WorkspaceId] ?? i.badge })) }));
  const current = workspaceOfPage(menu, page);
  const mobileTabs = mobileTabItems(menu, page, badges);
  // global search: each workspace (from the menu) and each other tab ("Demos › Scheduled")
  const searchExtra = searchTabEntries(menu);
  const key = `${page}-${target.n}`;
  const memberSection = MEMBER_SECTION[page];
  const waiting = !metricsKnown && current?.id === 'demos';

  return (
    <DashboardShell
      title="Amuwa Sales"
      subtitle={roleLabel}
      ariaLabel="Sales navigation"
      groups={groups}
      active={current?.id ?? (page === 'fv-add' ? 'field-visits' : page)}
      onSelect={openNav}
      user={{ name: displayName, role: roleLabel }}
      onSignOut={() => void logout()}
      mobileTabs={mobileTabs}
      searchExtra={searchExtra}
      topLeft={
        <div className="hidden lg:block text-sm text-slate-500" title={profile?.email}>
          {profile?.department?.name || 'Sales'}
          {profile?.team?.name ? ` · ${profile.team.name}` : ''}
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
      {page === 'chat' ? (
        <ChatRoute />
      ) : waiting ? (
        <div role="status" className="p-8 text-sm text-slate-500">Loading</div>
      ) : (
        <div className="mx-auto w-full max-w-[1400px]">
          {isBA && (page === 'home' || current?.id === 'demos') && <DemoGoogleBanner google={google} />}
          {current && current.tabs.length > 1 && (
            <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={page} onSelect={id => open(id)}
              tabs={current.tabs.map(t => ({ id: t.page, label: t.label }))} />
          )}
          {page === 'home' && (
            <HomePage
              go={go}
              workspace={workspace}
              pipelineCounts={pipelineCounts ? { onboarding: { all: pipelineCounts.onboarding.all }, partPayments: pipelineCounts.partPayments ?? 0 } : null}
              open={next => open(next)}
              userName={displayName}
              roleLabel={roleLabel}
            />
          )}
          {page === 'assigned-leads' && <AssignedLeadsPage key={key} mode="leads" go={go} initialContactId={target.contactId} />}
          {page === 'demos-to-schedule' && <AssignedLeadsPage key={key} mode="demos" go={go} initialContactId={target.contactId} initialDemoStatus={target.contactId ? undefined : 'DEMO_REQUIRED'} />}
          {page === 'demos-done' && <AssignedLeadsPage key={key} mode="demos" go={go} initialContactId={target.contactId} initialDemoStatus="DEMO_COMPLETED" />}
          {page === 'tasks' && <TasksPage key={key} go={go} initialContactId={target.contactId} initialStage={target.stage} initialFilter={target.filter} />}
          {(page === 'leads' || page === 'potential' || page === 'onboarding' || page === 'part-payments') && (
            <PipelineWorkspace section={page} counts={pipelineCounts} leadFilters appointo startWithAdd={page === 'leads' && !!target.addLead} resetKey={target.n} onNavigate={(next: string) => open(next)} />
          )}
          {/* this page lists follow-ups on leads the BA added; handed-over clients' follow-ups live in My clients */}
          {page === 'follow-ups' && isBA && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900" data-testid="ba-client-follow-ups">
              <span>Follow-ups for clients your Telecallers handed over to you are in <b>Sales pipeline › My clients</b>.</span>
              <button type="button" className="font-semibold underline underline-offset-2" onClick={() => go('tasks', { filter: 'FOLLOW_UP' })}>Open client follow-ups</button>
            </div>
          )}
          {memberSection && (
            <MemberSections key={key} section={memberSection} currentUserId={userId} userName={displayName} workspace={workspace} onOpenInvoices={() => open('invoices')} />
          )}
          {isFieldVisitPage(page) && (
            <FieldVisitWorkspace
              page={page}
              overviewFilter={state.fvFilter}
              onNavigate={next => open(next)}
              afterAdd="fv-added"
              renderAddLead={a => <QuickLeadForm onCancel={a.onCancel} onSaved={a.onSaved} />}
            />
          )}
          {page === 'quotations' && <QuotationsPage key={key} negotiationFor={target.negotiationFor} />}
          {page === 'proposals' && <ProposalsPage key={key} onOpen={quotationId => go('quotation', { quotationId })} />}
          {page === 'quotation' && <QuotationPage key={key} go={go} initialContactId={target.contactId} initialQuotationId={target.quotationId} negotiationFor={target.negotiationFor} />}
          {page === 'demos' && <DemoSchedulePage key={key} go={go} initialContactId={target.contactId} openNew={!!target.newDemo} />}
          {page === 'scope' && <ScopePage key={key} go={go} initialContactId={target.contactId} initialScopeId={target.scopeId} />}
          {page === 'digital-profile' && <DigitalProfilePage key={key} go={go} initialContactId={target.contactId} />}
          {page === 'research' && <ResearchWorkspacePage key={key} go={go} initialContactId={target.contactId} restoreLast={target.n === 0} />}
          {page === 'subscriptions' && <SubscriptionsPage key={key} />}
          {page === 'demo-languages' && <DemoSetupPage key={key} />}
          {(page === 'crocodial-calls' || page === 'crocodial-leads') && <CrocodialWorkspacePage tab={page === 'crocodial-calls' ? 'calls' : 'leads'} />}
          {page === 'crocodial-assigned' && <AssignedClientsCallsPanel key={key} />}
          {page === 'demo-board' && <DemoBoardPage key={key} go={go} />}
          {page === 'meeting-notes' && <MeetingNotesPage key={key} go={go} />}
          {page === 'availability' && <MyAvailabilityPage key={key} go={go} />}
          {page === 'appointments' && <MyAppointmentsPage key={key} />}
          {page === 'income' && <OpenWalletInstead />}
          {page === 'raise-issue' && <IssuesRoute />}
          {page === 'my-performance' && <MySalesPerformance />}
          {page === 'work-reports' && <ReportsRoute />}
        </div>
      )}
    </DashboardShell>
  );
};
