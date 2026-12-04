import React, { useEffect, useState } from 'react';
import { CalendarClock, ClipboardList, Headphones, Home, MapPinned, PhoneCall, Target } from 'lucide-react';
import { OpenWalletInstead } from '../wallet/OpenWalletInstead';
import { useAuth } from '../../context/AuthContext';
import { navigateTo } from '../../utils/router';
import { DashboardShell, PageTitle, groupNavItems } from '../layout/shell';
import { BOTTOM_BAR_PREFERENCES } from '../layout/mobileNav';
import { LeaveCenter } from '../leave/LeaveCenter';
import { NotificationBell } from '../notifications/NotificationBell';
import { NotificationsPage } from '../notifications/NotificationsPage';
import { ISSUES_NAV, IssuesRoute } from '../issues/IssuesRoute';
import { useOpenIssuesRequest } from '../issues/issueEvents';
import { REPORTS_NAV, ReportsRoute } from '../reports/ReportsRoute';
import { useOpenReportsRequest, useReportsBadge } from '../reports/reportEvents';
import { FIELD_VISIT_GROUP_ID, FIELD_VISIT_NAV, FIELD_VISIT_SEGMENT, FieldVisitWorkspace, fieldVisitPageFromSegment, isFieldVisitPage, type FieldVisitPage } from '../field-visit/FieldVisitWorkspace';
import { HomePage } from './HomePage';
import { ConvertLead } from './ConvertLead';
import { BookDemo } from '../demo-pipeline/BookDemo';
import { MyDemosPage } from '../demo-pipeline/MyDemosPage';
import { RequestDemo } from './RequestDemo';
import { useOpenSyncRequest } from '../business-associate/syncEvents';
import { LeadDialog, LeadsPage, telecallerLeadsApi } from './LeadsPage';
import { TasksPage } from './TasksPage';
import { MyCallPerformance } from '../hr/performance/TelecallerProfile';

import { CROCODIAL_SECTION_NAV_ID, CrocodialSection } from '../crocodial/CrocodialSection';
export type TelecallerPage = 'home' | 'tasks' | 'leads' | 'demos' | 'income' | 'call-performance' | 'raise-issue' | 'work-reports' | 'notifications' | 'crocodial-section' | FieldVisitPage;
export interface TelecallerNavigate {
  (page: TelecallerPage, options?: { status?: string; addLead?: boolean; leadId?: string }): void;
}

const NAV: { id: string; label: string; icon: React.ElementType; children?: { id: string; label: string }[] }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'tasks', label: 'Tasks', icon: ClipboardList },
  { id: 'leads', label: 'Leads', icon: Target },
  // the demos booked from leads (20270316000100): the system matches the Business Associate
  { id: 'demos', label: 'My Demos', icon: CalendarClock },
  // sales incentives (20270119000100): what the telecaller has earned
  // weekly calls against the target (docs/hr-dashboard-upgrade.md, Phase 3): the Telecaller's own figures only
  { id: 'call-performance', label: 'My Call Performance', icon: Headphones },
  // Crocodial (design 2026-12-04, 5.5): every Sales and Support dashboard has it; it says so when the account is not connected
  { id: CROCODIAL_SECTION_NAV_ID, label: 'Crocodial', icon: PhoneCall },
  // Field Visit: planning and recording visits to leads, inside this same dashboard
  { id: FIELD_VISIT_GROUP_ID, label: 'Field Visit', icon: MapPinned, children: FIELD_VISIT_NAV },
  { ...REPORTS_NAV },
  { ...ISSUES_NAV }
];

export const TELECALLER_BASE = (userId: string) => `/telecaller/dashboard/${userId}`;

export function parseTelecallerPage(path: string): TelecallerPage {
  const seg = path.replace(/\/+$/, '').split('/')[4];
  const visit = fieldVisitPageFromSegment(seg);
  if (visit) return visit;
  return seg === 'tasks' || seg === 'leads' || seg === 'demos' || seg === 'income' || seg === 'call-performance' || seg === 'notifications' || seg === 'raise-issue' || seg === 'work-reports' || seg === 'crocodial-section' ? seg : 'home';
}

/**
 * The Telecaller workspace: Home, Tasks (the contact sheets the Department Head assigned) and Leads. Every page reads and writes the CRM
 * database through the API; the database lets a Telecaller see only their own contacts and leads.
 */
export const TelecallerDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const userId = user?.id || profile?.id || '';
  const [page, setPage] = useState<TelecallerPage>(() => parseTelecallerPage(window.location.pathname));
  // a filter or "open the Add Lead form" that the page being opened should start with
  const [intent, setIntent] = useState<{ status?: string; addLead?: boolean; leadId?: string; n: number }>({ n: 0 });

  useEffect(() => {
    const onPop = () => setPage(parseTelecallerPage(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go: TelecallerNavigate = (next, options) => {
    setIntent(i => ({ ...options, n: i.n + 1 }));
    setPage(next);
    navigateTo(next === 'home' ? TELECALLER_BASE(userId) : `${TELECALLER_BASE(userId)}/${isFieldVisitPage(next) ? FIELD_VISIT_SEGMENT[next] : next}`);
  };

  useOpenIssuesRequest(React.useCallback(() => go('raise-issue'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  useOpenReportsRequest(React.useCallback(() => go('work-reports'), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  // a notification about one of this Telecaller's demos opens My Demos on that lead (20270327000100)
  useOpenSyncRequest('telecaller', React.useCallback(d => go('demos', { leadId: d.leadId }), [userId])); // eslint-disable-line react-hooks/exhaustive-deps
  const reportsBadge = useReportsBadge();
  const displayName = profile?.fullName || user?.name || 'Telecaller';
  // the menu reads in sections, like the Team Member's: Home on top, then Sales, Work and Team
  const groups = groupNavItems(NAV.map(n => (n.id === REPORTS_NAV.id ? { ...n, badge: reportsBadge } : n)), [
    { ids: ['home'] },
    { label: 'Sales', ids: ['leads', 'demos', FIELD_VISIT_GROUP_ID, 'income', 'call-performance', CROCODIAL_SECTION_NAV_ID] },
    { label: 'Work', ids: ['tasks', REPORTS_NAV.id] },
    { label: 'Team', ids: [ISSUES_NAV.id] }
  ]);

  return (
    <DashboardShell
      bottomBar={BOTTOM_BAR_PREFERENCES.TELECALLER}
      title="Amuwa Sales"
      subtitle="Telecaller"
      ariaLabel="Telecaller navigation"
      groups={groups}
      active={page === 'notifications' ? '' : page}
      onSelect={id => go(id as TelecallerPage)}
      user={{ name: displayName, role: 'Telecaller' }}
      onSignOut={() => void logout()}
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
        {page === 'home' && <HomePage go={go} />}
        {page === 'tasks' && <TasksPage key={`tasks-${intent.n}`} initialStatus={intent.status} />}
        {page === 'leads' && <LeadsPage key={`leads-${intent.n}`} scopeFilters openAdd={!!intent.addLead} renderRowAction={(lead, reload) => <span className="inline-flex items-center gap-1.5"><RequestDemo lead={lead} onDone={reload} /><BookDemo lead={lead} onDone={reload} /><ConvertLead lead={lead} onDone={reload} /></span>} />}
        {page === 'demos' && <MyDemosPage key={`demos-${intent.n}`} highlightLeadId={intent.leadId} />}
        {page === 'income' && <OpenWalletInstead />}
        {page === 'call-performance' && <MyCallPerformance profileId={userId} />}
        {page === 'notifications' && <NotificationsPage />}
        {page === CROCODIAL_SECTION_NAV_ID && <CrocodialSection />}
        {page === 'raise-issue' && <IssuesRoute />}
        {page === 'work-reports' && <ReportsRoute />}
        {isFieldVisitPage(page) && (
          <FieldVisitWorkspace
            page={page}
            onNavigate={next => go(next)}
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
