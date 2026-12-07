import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BookOpen, CalendarRange, ClipboardList, FileText, FolderKanban, Home, LayoutDashboard, LineChart, ListChecks, ListTodo, Users } from 'lucide-react';
import type { AiStudioOverview } from '../../../shared/contracts';
import { useAuth } from '../../context/AuthContext';
import { useNotifications } from '../../context/NotificationContext';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { navigateTo } from '../../utils/router';
import { CHAT_NAV, ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { ISSUES_NAV, IssuesRoute } from '../issues/IssuesRoute';
import { openFromNotification, useOpenIssuesRequest } from '../issues/issueEvents';
import { DashboardShell, groupNavItems, type ShellNavGroup } from '../layout/shell';
import { LeaveCenter } from '../leave/LeaveCenter';
import { NotificationBell } from '../notifications/NotificationBell';
import { lazyPage } from '../../lib/lazyPage';
import { AiStudioHomePage } from './AiStudioHome';
import { AiStudioOverviewPage } from './AiStudioOverview';
import { AI_STUDIO_CHANGED_EVENT, useOpenAiStudioRequest } from './aiStudioEvents';
import { AI_STUDIO_BASE, parseAiStudioPage, parseAiStudioRecord, type AiStudioPage } from './aiStudioPages';

// (Phase 1b) every page but the landing one (Home / Overview) is downloaded when it is first opened
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const PerformanceApprovals = lazyPage(() => import('../performance/PerformanceApprovals'), 'PerformanceApprovals');
// 20270415002400 (D7): the draft scorecard next to the performance records
const PerformanceWithScorecard = lazyPage(() => import('./ScorecardDraft'), 'PerformanceWithScorecard');
// 20270415002500 (D12): a Team Member's own approved performance records
const MyPerformance = lazyPage(() => import('./MyPerformance'), 'MyPerformance');
const KnowledgeBase = lazyPage(() => import('./KnowledgeBase'), 'KnowledgeBase');
const AiStudioMyTasks = lazyPage(() => import('./AiStudioMyTasks'), 'AiStudioMyTasks');
const DepartmentTasks = lazyPage(() => import('./AiStudioProjects'), 'DepartmentTasks');
const MemberProjects = lazyPage(() => import('./AiStudioProjects'), 'MemberProjects');
const ProjectManagement = lazyPage(() => import('./AiStudioProjects'), 'ProjectManagement');
const DailyReportsPage = lazyPage(() => import('./AiStudioReports'), 'DailyReportsPage');
const DepartmentReports = lazyPage(() => import('./AiStudioReports'), 'DepartmentReports');
const AiStudioTeam = lazyPage(() => import('./AiStudioTeam'), 'AiStudioTeam');
const LeadWeeklyReport = lazyPage(() => import('./AiStudioWeekly'), 'LeadWeeklyReport');

export { AI_STUDIO_BASE, parseAiStudioPage, parseAiStudioRecord, type AiStudioPage } from './aiStudioPages';

type Who = 'HEAD' | 'LEAD' | 'MEMBER';
const WHO_LABEL: Record<Who, string> = { HEAD: 'Department Head', LEAD: 'Team Lead', MEMBER: 'Team Member' };

/** Waiting reports for the Daily Report badge (the Team Lead's team, the Department Head's approvals). Read again after every change. */
function useWaitingReports(who: Who): number {
  const [n, setN] = useState(0);
  const load = useCallback(() => {
    if (who === 'MEMBER') return;
    aiStudioApi.overview().then((o: AiStudioOverview) => setN(who === 'HEAD' ? o.department?.reportsAwaitingHead ?? 0 : o.team?.reportsToReview ?? 0), () => undefined);
  }, [who]);
  useEffect(() => {
    load();
    window.addEventListener(AI_STUDIO_CHANGED_EVENT, load);
    return () => window.removeEventListener(AI_STUDIO_CHANGED_EVENT, load);
  }, [load]);
  return n;
}

/**
 * The AI Studio dashboard of the Team Member, the Team Lead and the Department Head (one component: the person's real role in the database picks the menu
 * and the pages; the database decides what each page may show). Attendance and the meeting requests are the CRM's own pages (the shell adds them), and
 * Chat, Raise an Issue, Notifications and Leave are the shared ones.
 */
export const AiStudioDashboard: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const { unreadCount } = useNotifications();
  const chatUnread = useChatNavBadge();
  const userId = user?.id || profile?.id || '';
  const who: Who = profile?.role === 'DEPARTMENT_HEAD' ? 'HEAD' : profile?.role === 'TEAM_HEAD' ? 'LEAD' : 'MEMBER';
  const waiting = useWaitingReports(who);
  const [rawPage, setPage] = useState<AiStudioPage>(() => parseAiStudioPage(window.location.pathname));
  // (Phase 1b) the task named in the address (/my-tasks/<id>), and the status a Home card asked My Tasks to start with
  const [record, setRecord] = useState<string | null>(() => parseAiStudioRecord(window.location.pathname));
  const [taskStatus, setTaskStatus] = useState('');
  // Performance Management is the Team Lead's and the Department Head's (20270213000100): a Team Member who opens its address gets the Overview
  // (the database refuses them too)
  // the Weekly Report is the Team Lead's (20270308000100: Team Lead -> the Super Admin); anyone else who opens its address gets the Overview
  // My Tasks is the Team Member's and Team Lead's (the Department Head has the department's Tasks)
  const page: AiStudioPage = (rawPage === 'performance' && who === 'MEMBER') || (rawPage === 'my-performance' && who !== 'MEMBER') || (rawPage === 'weekly-report' && who !== 'LEAD') || (rawPage === 'my-tasks' && who === 'HEAD') ? 'overview' : rawPage;
  // a notification opens the item again even when its page is already on screen
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const onPop = () => { setPage(parseAiStudioPage(window.location.pathname)); setRecord(parseAiStudioRecord(window.location.pathname)); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = useCallback((next: AiStudioPage, opts?: { status?: string; record?: string | null }) => {
    setPage(next);
    setRecord(opts?.record ?? null);
    setTaskStatus(opts?.status ?? '');
    const base = next === 'overview' ? AI_STUDIO_BASE(userId) : `${AI_STUDIO_BASE(userId)}/${next}`;
    navigateTo(opts?.record ? `${base}/${encodeURIComponent(opts.record)}` : base);
  }, [userId]);
  // closing the task opened from an address keeps the page and drops the record from the address
  const closeRecord = useCallback(() => { setRecord(null); if (parseAiStudioRecord(window.location.pathname)) navigateTo(`${AI_STUDIO_BASE(userId)}/${page}`); }, [userId, page]);

  useOpenChatRequest(useCallback(() => setPage('chat'), []));
  useOpenIssuesRequest(useCallback(() => setPage('raise-issue'), []));
  // a task notification opens it in My Tasks (the Department Head: Tasks); TaskList opens the pending task itself
  useOpenAiStudioRequest(useCallback(d => { setNonce(n => n + 1); go(d.kind === 'task' ? (who === 'HEAD' ? 'tasks' : 'my-tasks') : d.kind === 'project' || d.kind === 'releases' ? 'projects' : d.kind === 'weekly' ? 'weekly-report' : d.kind === 'kb-link' || d.kind === 'kb-learning' ? 'knowledge' : 'daily-report'); }, [go, who]));

  const items = [
    { id: 'overview', label: who === 'HEAD' ? 'Overview' : 'Home', icon: who === 'HEAD' ? LayoutDashboard : Home },
    ...(who === 'HEAD'
      ? [
          { id: 'projects', label: 'Project Management', icon: FolderKanban },
          { id: 'tasks', label: 'Tasks', icon: ListChecks },
          { id: 'team', label: 'Team Management', icon: Users },
          { id: 'daily-report', label: 'Daily Reports', icon: FileText, badge: waiting },
          { id: 'performance', label: 'Performance Management', icon: LineChart },
          { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen }
        ]
      : [
          { id: 'my-tasks', label: 'My Tasks', icon: ListTodo },
          { id: 'projects', label: 'Projects', icon: ClipboardList },
          { id: 'daily-report', label: 'Daily Report', icon: FileText, badge: who === 'LEAD' ? waiting : 0 },
          // its own side-panel entry for the Team Lead (not a tab of Daily Report); the Team Member has none
          // (20270308000100) the Team Lead's weekly team report for the Super Admin
          ...(who === 'LEAD' ? [{ id: 'weekly-report', label: 'Weekly Report', icon: CalendarRange }] : []),
          ...(who === 'LEAD' ? [{ id: 'performance', label: 'Performance Management', icon: LineChart }] : []),
          ...(who === 'MEMBER' ? [{ id: 'my-performance', label: 'My Performance', icon: LineChart }] : []),
          { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen }
        ]),
    { ...ISSUES_NAV },
    { ...CHAT_NAV, badge: chatUnread },
    { id: 'notifications', label: 'Notification Center', icon: Bell, badge: unreadCount }
  ];
  // Attendance and Meeting Request come first (the shell adds them); then the AI Studio work; then the shared sections, as in the other dashboards
  const groups: ShellNavGroup[] = groupNavItems(items, [
    { ids: who === 'HEAD' ? ['overview', 'projects', 'tasks', 'team', 'daily-report', 'performance', 'knowledge'] : who === 'LEAD' ? ['overview', 'my-tasks', 'projects', 'daily-report', 'weekly-report', 'performance', 'knowledge'] : ['overview', 'my-tasks', 'projects', 'daily-report', 'my-performance', 'knowledge'] },
    { label: 'Team', ids: ['raise-issue', 'chat', 'notifications'] }
  ]);
  const displayName = profile?.fullName || user?.name || 'AI Studio';
  const key = `${page}-${nonce}`;
  // (Phase 1b) phones and tablets: staging's five-tab phone bar (docs/MOBILE_UI_GUIDELINES.md "Phone tab bar"); the hamburger keeps the whole
  // menu. The Department Head keeps the menu only.
  const mobileTabs = who === 'HEAD' ? undefined : [
    { id: 'overview', label: 'Home', icon: Home },
    { id: 'my-tasks', label: 'Tasks', icon: ListTodo },
    who === 'LEAD' ? { id: 'projects', label: 'Projects', icon: ClipboardList } : { id: 'raise-issue', label: 'Issues', icon: ISSUES_NAV.icon },
    { id: 'daily-report', label: 'Reports', icon: FileText, badge: who === 'LEAD' ? waiting : 0 },
    { id: CHAT_NAV.id, label: 'Chat', icon: CHAT_NAV.icon, badge: chatUnread }
  ].map(t => ({ ...t, active: page === t.id }));
  const homeGo = (p: 'my-tasks' | 'daily-report' | 'raise-issue' | 'weekly-report' | 'projects', status?: string) => go(p === 'weekly-report' && who !== 'LEAD' ? 'daily-report' : p, { status });

  return (
    <DashboardShell
      title="AI Studio"
      subtitle={WHO_LABEL[who]}
      ariaLabel="AI Studio navigation"
      groups={groups}
      active={page}
      meetingsLabel="Meeting Request"
      onSelect={id => go(id as AiStudioPage)}
      user={{ name: displayName, role: WHO_LABEL[who] }}
      onSignOut={() => void logout()}
      topLeft={
        <div className="hidden lg:block text-sm text-slate-500" title={profile?.email}>
          {profile?.department?.name || 'AI Studio'}
          {profile?.team?.name && who !== 'HEAD' ? ` · ${profile.team.name}` : ''}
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
      mobileTabs={mobileTabs}
    >
      {page === 'overview' && (who === 'HEAD'
        ? <AiStudioOverviewPage go={p => go(p === 'reports' ? 'daily-report' : p)} />
        : <AiStudioHomePage go={homeGo} name={profile?.fullName} fallback={<AiStudioOverviewPage go={p => go(p === 'reports' ? 'daily-report' : p === 'projects' ? 'my-tasks' : p)} />} />)}
      {page === 'my-tasks' && who !== 'HEAD' && <AiStudioMyTasks key={`${key}-${taskStatus}`} role={who} initialStatus={taskStatus} openTaskId={record} onCloseTask={closeRecord} />}
      {page === 'projects' && (who === 'HEAD' ? <ProjectManagement key={key} role="HEAD" /> : <MemberProjects key={key} role={who} onOpenTasks={() => go('my-tasks')} />)}
      {page === 'tasks' && who === 'HEAD' && <DepartmentTasks key={key} role="HEAD" />}
      {page === 'team' && who === 'HEAD' && <AiStudioTeam canChange departmentSlug={profile?.department?.slug || 'ai-studio'} />}
      {page === 'daily-report' && (who === 'HEAD' ? <DepartmentReports key={key} role="HEAD" /> : <DailyReportsPage key={key} role={who} />)}
      {page === 'weekly-report' && who === 'LEAD' && <LeadWeeklyReport key={key} />}
      {page === 'performance' && who !== 'MEMBER' && (
        <PerformanceWithScorecard role={who}><PerformanceApprovals title="Performance Management"
          subtitle={who === 'LEAD'
            ? 'Your team members: their tasks and daily reports, your review of each report, and your evaluation of their performance.'
            : 'AI Studio: every Team Lead and team member, the Team Leads\' evaluations of their members, and your evaluation of each Team Lead.'} /></PerformanceWithScorecard>
      )}
      {page === 'my-performance' && who === 'MEMBER' && <MyPerformance key={key} />}
      {page === 'knowledge' && <KnowledgeBase key={key} />}
      {page === 'raise-issue' && <IssuesRoute />}
      {page === 'chat' && <ChatRoute />}
      {page === 'notifications' && <NotificationsPage onOpenItem={n => void openFromNotification(n)} />}
    </DashboardShell>
  );
};

export default AiStudioDashboard;
