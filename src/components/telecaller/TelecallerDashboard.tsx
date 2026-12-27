import React, { useEffect, useState } from 'react';
import type { FieldVisitFilter } from '../../../shared/contracts';
import { useAuth } from '../../context/AuthContext';
import { navigateTo } from '../../utils/router';
import { DashboardShell, PageTitle } from '../layout/shell';
import { mobileTabItems, pageFromPath, pageOfNav, pathOfPage, resolvePage, searchTabEntries, toShellGroups, workspaceLabel, workspaceOfPage } from '../layout/roleNav';
import type { WorkspaceId } from '../layout/workspaces';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { LeaveCenter } from '../leave/LeaveCenter';
import { useOpenNotificationCenterRequest } from '../notifications/notificationCenterEvents';
import { NotificationBell } from '../notifications/NotificationBell';
import { IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { FIELD_VISIT_SEGMENT, FieldVisitWorkspace, fieldVisitFilterOfPage, isFieldVisitPage, type FieldVisitPage } from '../field-visit/FieldVisitWorkspace';
import { HomePage } from './HomePage';
import { ConvertLead } from './ConvertLead';
import { BookDemo } from '../demo-pipeline/BookDemo';
import { RequestDemo } from './RequestDemo';
import { useOpenSyncRequest } from '../business-associate/syncEvents';
import { LeadDialog, LeadsPage, telecallerLeadsApi } from './LeadsPage';
import { lazyPage } from '../../lib/lazyPage';
import { tcMenu, type TcSection } from './tcNav';
// Pages opened from the menu: their code is downloaded when the page is first opened, not with the dashboard (src/lib/lazyPage.tsx).
const OpenWalletInstead = lazyPage(() => import('../wallet/OpenWalletInstead'), 'OpenWalletInstead');
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const MyDemosPage = lazyPage(() => import('../demo-pipeline/MyDemosPage'), 'MyDemosPage');
const TasksPage = lazyPage(() => import('./TasksPage'), 'TasksPage');
const MyCallPerformance = lazyPage(() => import('../hr/performance/TelecallerProfile'), 'MyCallPerformance');
const MySalesPerformance = lazyPage(() => import('../sales-performance/MySalesPerformance'), 'MySalesPerformance');
const CrocodialWorkspacePage = lazyPage(() => import('../business-associate/CrocodialWorkspacePage'), 'CrocodialWorkspacePage');

export type TelecallerPage = 'home' | 'tasks' | 'leads' | 'demos' | 'income' | 'call-performance' | 'raise-issue' | 'work-reports' | 'notifications' | FieldVisitPage;
export interface TelecallerNavigate {
  (page: TelecallerPage, options?: { status?: string; addLead?: boolean; leadId?: string }): void;
}

export const TELECALLER_BASE = (userId: string) => `/telecaller/dashboard/${userId}`;
const MENU = tcMenu();

/** The page an address names, and the lead-list filter an old field-visit address meant (those lists are Overview's filters now). */
export function parseTelecallerPage(path: string): { page: TcSection; fvFilter?: FieldVisitFilter } {
  const segs = path.replace(/\/+$/, '').split('/').slice(4).filter(Boolean);
  const old = (Object.keys(FIELD_VISIT_SEGMENT) as FieldVisitPage[]).find(p => FIELD_VISIT_SEGMENT[p] === segs[0]);
  return { page: pageFromPath(MENU, segs, 'home'), fvFilter: old ? fieldVisitFilterOfPage(old) : undefined };
}

/**
 * The Telecaller workspace: calling lists, their leads, demos booked, Crocodial, field visits. The menu is tcNav.ts
 * (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md). Every page reads and writes the CRM database through the API;
 * the database lets a Telecaller see only their own contacts and leads.
 */
export const TelecallerDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const userId = user?.id || profile?.id || '';
  const [state, setState] = useState<{ page: TcSection; fvFilter?: FieldVisitFilter }>(() => parseTelecallerPage(window.location.pathname));
  const page = state.page;
  // a filter or "open the Add Lead form" that the page being opened should start with
  const [intent, setIntent] = useState<{ status?: string; addLead?: boolean; leadId?: string; n: number }>({ n: 0 });

  useEffect(() => {
    const onPop = () => setState(parseTelecallerPage(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /** Opens a page by its id (or an old page id): tabs, Home's buttons, notifications. */
  const open = (id: string, options?: { status?: string; addLead?: boolean; leadId?: string }) => {
    const next = resolvePage(MENU, id, 'home');
    setIntent(i => ({ ...options, n: i.n + 1 }));
    const path = pathOfPage(MENU, next);
    navigateTo(path ? `${TELECALLER_BASE(userId)}/${path}` : TELECALLER_BASE(userId));
    // after navigateTo: it fires popstate at once, whose handler reads the address (which has no filter); this keeps the filter asked for
    setState({ page: next, fvFilter: fieldVisitFilterOfPage(id) });
  };
  const go: TelecallerNavigate = (next, options) => open(next, options);

  useOpenIssuesRequest(React.useCallback(() => open('raise-issue'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  // a tapped Sales Motivation push opens the Notification Center (stage 6)
  useOpenNotificationCenterRequest(React.useCallback(() => open('notifications'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenReportsRequest(React.useCallback(() => open('work-reports'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  // a notification about one of this Telecaller's demos opens Demos on that lead (20270327000100)
  useOpenSyncRequest('telecaller', React.useCallback(d => open('demos', { leadId: d.leadId }), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  const reportsBadge = useReportsBadge();
  const displayName = profile?.fullName || user?.name || 'Telecaller';
  const badges: Partial<Record<WorkspaceId, number>> = { 'daily-reports': reportsBadge };
  const groups = toShellGroups(MENU).map(g => ({ ...g, items: g.items.map(i => ({ ...i, badge: badges[i.id as WorkspaceId] ?? i.badge })) }));
  const current = workspaceOfPage(MENU, page);

  return (
    <DashboardShell
      title="Amuwa Sales"
      subtitle="Telecaller"
      ariaLabel="Telecaller navigation"
      groups={groups}
      active={current?.id ?? (page === 'fv-add' ? 'field-visits' : page)}
      onSelect={id => open(pageOfNav(MENU, id, 'home'))}
      user={{ name: displayName, role: 'Telecaller' }}
      onSignOut={() => void logout()}
      mobileTabs={mobileTabItems(MENU, page, badges)}
      searchExtra={searchTabEntries(MENU)}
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
    >
      <div className="mx-auto w-full max-w-[1400px]">
        {current && current.tabs.length > 1 && (
          <WorkspaceTabs label={`${workspaceLabel(current)} sections`} active={page} onSelect={id => open(id)} tabs={current.tabs.map(t => ({ id: t.page, label: t.label }))} />
        )}
        {page === 'home' && <HomePage go={go} />}
        {page === 'tasks' && <TasksPage key={`tasks-${intent.n}`} initialStatus={intent.status} />}
        {page === 'leads' && <LeadsPage key={`leads-${intent.n}`} scopeFilters openAdd={!!intent.addLead} renderRowAction={(lead, reload) => <span className="inline-flex flex-wrap items-center gap-1.5">{/* already with the Business Associate: only In Appointo and Client details, no second demo request */}{!lead.converted && <><RequestDemo lead={lead} onDone={reload} /><BookDemo lead={lead} onDone={reload} /></>}<ConvertLead lead={lead} onDone={reload} /></span>} />}
        {page === 'demos' && <MyDemosPage key={`demos-${intent.n}`} highlightLeadId={intent.leadId} />}
        {page === 'income' && <OpenWalletInstead />}
        {page === 'my-performance' && <MySalesPerformance />}
        {page === 'call-performance' && <MyCallPerformance profileId={userId} />}
        {page === 'notifications' && <NotificationsPage />}
        {page === 'raise-issue' && <IssuesRoute />}
        {page === 'work-reports' && <ReportsRoute />}
        {(page === 'crocodial-calls' || page === 'crocodial-leads') && <CrocodialWorkspacePage tab={page === 'crocodial-calls' ? 'calls' : 'leads'} showDemos={false} demoRequest />}
        {isFieldVisitPage(page) && (
          <FieldVisitWorkspace
            page={page}
            overviewFilter={state.fvFilter}
            onNavigate={next => open(next)}
            renderAddLead={a => (
              <>
                <PageTitle title="Add Lead" subtitle="Add a lead you found on a field visit. It joins your leads like any other." />
                <LeadDialog api={telecallerLeadsApi} defaultSource={a.source} onClose={a.onCancel} onSaved={a.onSaved} />
              </>
            )}
          />
        )}
      </div>
    </DashboardShell>
  );
};
