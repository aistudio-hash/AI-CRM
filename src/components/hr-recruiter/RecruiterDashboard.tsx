import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, BarChart3, Bell, Briefcase, CalendarClock, ClipboardCheck, Handshake, LayoutDashboard, Phone, Scale, Settings, UserSearch, Users, Workflow } from 'lucide-react';
import { CHAT_NAV, ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { useAuth } from '../../context/AuthContext';
import { recruiterApi, type RecruiterQuery } from '../../lib/api/recruiter';
import { navigateTo } from '../../utils/router';
import { DashboardShell, groupNavItems } from '../layout/shell';
import { LeaveCenter } from '../leave/LeaveCenter';
import { MemberSettingsDashboard } from '../team-member/MemberSettingsDashboard';
import { NotificationBell } from '../notifications/NotificationBell';
import { NotificationsPage } from '../notifications/NotificationsPage';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Applications } from './Applications';
import { Assessments } from './Assessments';
import { Calls } from './Calls';
import { Decisions } from './Decisions';
import { Interviews } from './Interviews';
import { Overview } from './Overview';
import { PartnerRequests } from './PartnerRequests';
import { Pipeline } from './Pipeline';
import { Reports } from './Reports';
import { TalentPool } from './TalentPool';
import { Vacancies } from './Vacancies';
import { useLoad } from './ui';
import { RECRUITER_PHONE_TABS } from './recruiterNav';

export type RecruiterPage = 'dashboard' | 'vacancies' | 'applications' | 'pipeline' | 'calls' | 'interviews' | 'assessments' | 'decisions' | 'talent' | 'partners' | 'reports' | 'settings' | 'chat' | 'notifications';
export interface RecruiterTarget { applicationId?: string; vacancyId?: string; stage?: RecruiterQuery['stage'] }
export type RecruiterGo = (page: RecruiterPage, target?: RecruiterTarget) => void;

/**
 * The sidebar of the HR Recruiter (pages listed here; the sections are in RECRUITER_SECTIONS). There is no e-mail page: candidate messages are
 * sent by the server on its own.
 */
const NAV: { id: RecruiterPage; label: string; icon: React.ElementType; segment: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, segment: '' },
  { id: 'vacancies', label: 'Vacancies', icon: Briefcase, segment: 'vacancies' },
  { id: 'applications', label: 'Candidate Applications', icon: Users, segment: 'applications' },
  { id: 'pipeline', label: 'Candidate Pipeline', icon: Workflow, segment: 'pipeline' },
  { id: 'calls', label: 'Call Management', icon: Phone, segment: 'calls' },
  { id: 'interviews', label: 'Interview Management', icon: CalendarClock, segment: 'interviews' },
  { id: 'assessments', label: 'Assessment & Test Results', icon: ClipboardCheck, segment: 'assessments' },
  { id: 'decisions', label: 'Selection & Rejection', icon: Scale, segment: 'selection' },
  { id: 'talent', label: 'Talent Pool', icon: UserSearch, segment: 'talent-pool' },
  // HR Assistants, the HR head and the Super Admin only (the database refuses an HR Recruiter)
  { id: 'partners', label: 'Partner Requests', icon: Handshake, segment: 'partner-requests' },
  { id: 'reports', label: 'Recruitment Reports', icon: BarChart3, segment: 'reports' },
  { id: 'settings', label: 'Settings', icon: Settings, segment: 'settings' },
  // the company Chat (the same conversations as every other dashboard) and the notifications page
  { id: 'chat', label: CHAT_NAV.label, icon: CHAT_NAV.icon, segment: 'chat' },
  { id: 'notifications', label: 'Notifications', icon: Bell, segment: 'notifications' }
];
/** Work = the day's work (the overview, calls and follow-ups, the interview schedule); Recruitment = vacancies and candidates; Management. */
const RECRUITER_SECTIONS: { label: string; ids: RecruiterPage[]; collapsible: boolean }[] = [
  { label: 'Work', ids: ['dashboard', 'calls', 'interviews'], collapsible: true },
  { label: 'Recruitment', ids: ['vacancies', 'applications', 'pipeline', 'assessments', 'decisions', 'talent', 'partners'], collapsible: true },
  { label: 'Management', ids: ['reports', 'settings'], collapsible: true },
  { label: 'Communication', ids: ['chat', 'notifications'], collapsible: true }
];
export const RECRUITER_BASE = (userId: string) => `/hr-recruiter/dashboard/${userId}`;

export function parseRecruiterRoute(path: string): { page: RecruiterPage; id?: string } {
  const parts = path.replace(/\/+$/, '').split('/');
  const seg = parts[4] ?? '';
  const id = parts[5] || undefined;
  if (seg === 'notifications') return { page: 'notifications' };
  const found = NAV.find(n => n.segment === seg);
  return { page: found?.id ?? 'dashboard', id };
}

/**
 * The HR Recruiter workspace. Every page reads and writes through the API; the database lets a Recruiter see only the vacancies allocated to them and the
 * applications of those vacancies (HR leadership: all). Navigation here is convenience only, never authorization.
 */
export const RecruiterDashboard: React.FC<{ /** The HR Assistant's way back to the HR dashboard (the Recruiter has no other dashboard). */ back?: { label: string; onClick: () => void } }> = ({ back }) => {
  const { user, profile, logout } = useAuth();
  const userId = user?.id || profile?.id || '';
  const [route, setRoute] = useState(() => parseRecruiterRoute(window.location.pathname));
  const [initial, setInitial] = useState<{ stage?: RecruiterQuery['stage']; n: number }>({ n: 0 });
  const ctx = useLoad(() => recruiterApi.context(), []);

  useEffect(() => {
    const onPop = () => setRoute(parseRecruiterRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go: RecruiterGo = useCallback((page, target) => {
    const nav = NAV.find(n => n.id === page);
    const id = target?.applicationId ?? target?.vacancyId;
    setInitial(i => ({ stage: target?.stage, n: i.n + 1 }));
    setRoute({ page, id });
    const base = RECRUITER_BASE(userId);
    navigateTo(page === 'notifications' ? `${base}/notifications` : `${base}${nav?.segment ? `/${nav.segment}` : ''}${id ? `/${id}` : ''}`);
  }, [userId]);

  const displayName = profile?.fullName || user?.name || 'HR';
  const c = ctx.data;
  // the person's own designation, from the profile at once and the recruitment context once loaded. HR members (and the Managing Director)
  // open this workspace too: "HR Recruiter" is shown only to an HR Recruiter, never as a default while the context loads.
  const roleLabel = c?.designation
    || (profile?.role === 'SUPER_ADMIN' ? 'Managing Director'
      : profile?.hrSubRole === 'HR_RECRUITER' ? 'HR Recruiter'
      : profile?.role === 'DEPARTMENT_HEAD' ? 'HR Department Head'
      : profile?.hrSubRole === 'HR_ASSISTANT' ? 'HR Assistant'
      : 'HR');
  const chatUnread = useChatNavBadge();
  // a notification about a chat message (or any "open chat" request) opens the Chat page
  useOpenChatRequest(useCallback(() => go('chat'), [go]));
  const badgeOf = (id: RecruiterPage) => (id === 'applications' && c?.newApplications ? c.newApplications : id === 'chat' && chatUnread ? chatUnread : undefined);
  const items = NAV.filter(n => n.id !== 'partners' || c?.isLeadership).map(n => ({ id: n.id, label: n.label, icon: n.icon, badge: badgeOf(n.id), count: undefined }));
  const groups = groupNavItems(items, RECRUITER_SECTIONS);

  return (
    <DashboardShell
      title="Amuwa HR"
      subtitle="Recruitment"
      ariaLabel="HR Recruiter navigation"
      groups={groups}
      active={route.page}
      onSelect={id => go(id as RecruiterPage)}
      mobileTabs={RECRUITER_PHONE_TABS.map(t => ({ ...t, active: route.page === t.id, badge: badgeOf(t.id) }))}
      user={{ name: displayName, role: roleLabel }}
      onSignOut={() => void logout()}
      // one line, shown only where the top bar has room: with the Back button, Leave and the availability chips it squeezed into a column, one word per line
      topLeft={<div className="hidden 2xl:block truncate whitespace-nowrap text-sm text-slate-500" title={profile?.email}>{profile?.department?.name || 'HR'} · Recruitment</div>}
      topActions={<>
        {back && (
          // the label only on very wide screens: with it the top bar did not fit a 1366 px laptop (Sign out was pushed off the screen)
          <button type="button" onClick={back.onClick} title={back.label} aria-label={back.label} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-indigo-700 hover:bg-indigo-50" data-testid="recruitment-back">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> <span className="hidden 2xl:inline">{back.label}</span>
          </button>
        )}
        <LeaveCenter /><NotificationBell />
      </>}
      wide
      flush={route.page === 'chat'}
      ceoAvailability
    >
      {/* Chat does not depend on the recruitment data: it opens even if that fails to load */}
      {route.page === 'chat' ? <ChatRoute /> : (
      <>
      {/* the Vacancies pages use the full content width (the vacancy detail lays out three columns across it); the other pages keep the calm column */}
      <div className={route.page === 'vacancies' ? 'w-full' : 'mx-auto w-full max-w-[1400px]'}>
        {ctx.loading && !c ? <Spinner /> : ctx.error || !c ? (
          <ErrorBanner message={ctx.error ?? 'The recruiter workspace could not be opened.'} onRetry={ctx.reload} />
        ) : (
          <>
            {route.page === 'dashboard' && <Overview ctx={c} go={go} />}
            {route.page === 'vacancies' && <Vacancies ctx={c} go={go} openId={route.id} onChanged={ctx.reload} />}
            {route.page === 'applications' && <Applications key={`apps-${initial.n}`} ctx={c} go={go} applicationId={route.id} initial={initial.stage ? { stage: initial.stage } : undefined} onChanged={ctx.reload} />}
            {route.page === 'pipeline' && <Pipeline ctx={c} go={go} />}
            {route.page === 'calls' && <Calls ctx={c} go={go} onChanged={ctx.reload} />}
            {route.page === 'interviews' && <Interviews ctx={c} go={go} onChanged={ctx.reload} />}
            {route.page === 'assessments' && <Assessments ctx={c} go={go} />}
            {route.page === 'decisions' && <Decisions ctx={c} go={go} onChanged={ctx.reload} />}
            {route.page === 'talent' && <TalentPool />}
            {route.page === 'partners' && <PartnerRequests />}
            {route.page === 'reports' && <Reports ctx={c} />}
            {route.page === 'settings' && <MemberSettingsDashboard currentUserId={userId} userName={displayName} />}
            {route.page === 'notifications' && <NotificationsPage />}
          </>
        )}
      </div>
      </>
      )}
    </DashboardShell>
  );
};
