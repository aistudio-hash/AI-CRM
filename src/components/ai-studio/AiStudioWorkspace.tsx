import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Bell, BookOpen, CalendarDays, CalendarRange, FileText, FolderKanban, Gauge, LayoutDashboard, ListChecks, Radar, UserCheck, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDepartments } from '../../context/DepartmentContext';
import { useNotifications } from '../../context/NotificationContext';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { CHAT_NAV, ChatRoute, useChatNavBadge } from '../chat/ChatRoute';
import { useOpenChatRequest } from '../chat/chatEvents';
import { openFromNotification } from '../issues/issueEvents';
import { DashboardShell, groupNavItems, navStyles, type ShellNavGroup } from '../layout/shell';
import { NotificationBell } from '../notifications/NotificationBell';
import { AiStudioOverviewPage } from './AiStudioOverview';
import { AI_STUDIO_CHANGED_EVENT, useOpenAiStudioRequest } from './aiStudioEvents';
import { useRememberedPage } from '../../hooks/useRememberedPage';
import { lazyPage } from '../../lib/lazyPage';

// (Phase 1b, AS-11) every page but the Overview is downloaded when it is first opened
const NotificationsPage = lazyPage(() => import('../notifications/NotificationsPage'), 'NotificationsPage');
const PerformanceApprovals = lazyPage(() => import('../performance/PerformanceApprovals'), 'PerformanceApprovals');
// 20270415002400 (D7): the draft scorecard next to the performance records
const PerformanceWithScorecard = lazyPage(() => import('./ScorecardDraft'), 'PerformanceWithScorecard');
// 20270415002600 (plan §24): the Managing Director's Engineering Command Centre, the workspace's landing page
const CommandCentre = lazyPage(() => import('./CommandCentre'), 'CommandCentre');
const KnowledgeBase = lazyPage(() => import('./KnowledgeBase'), 'KnowledgeBase');
const AiStudioPeoplePage = lazyPage(() => import('./AiStudioPeople'), 'AiStudioPeoplePage');
const DepartmentTasks = lazyPage(() => import('./AiStudioProjects'), 'DepartmentTasks');
const ProjectManagement = lazyPage(() => import('./AiStudioProjects'), 'ProjectManagement');
const DepartmentReports = lazyPage(() => import('./AiStudioReports'), 'DepartmentReports');
const AdminWeeklyReports = lazyPage(() => import('./AiStudioWeekly'), 'AdminWeeklyReports');
// 20270508000200: the Super Admin's leave requests of AI Studio
const AiStudioLeave = lazyPage(() => import('./AiStudioLeave'), 'AiStudioLeave');

const AttendancePage = React.lazy(() => import('../attendance/AttendancePage'));

const AI_STUDIO_WORKSPACE_PAGES = ['command', 'overview', 'projects', 'leads', 'members', 'tasks', 'reports', 'weekly', 'leave', 'performance', 'knowledge', 'chat', 'notifications'] as const;
type Page = (typeof AI_STUDIO_WORKSPACE_PAGES)[number];

/** Reports waiting for the Super Admin's final decision (the badge of Daily Reports). */
function useAwaitingFinal(): number {
  const [n, setN] = useState(0);
  const load = useCallback(() => {
    aiStudioApi.overview().then(o => setN(o.department?.reportsAwaitingHead ?? 0), () => undefined);
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(AI_STUDIO_CHANGED_EVENT, load);
    return () => window.removeEventListener(AI_STUDIO_CHANGED_EVENT, load);
  }, [load]);
  return n;
}

/**
 * AI Studio, managed by the Super Admin as its Department Head. It opens from the Super Admin's own sidebar and has a sidebar of its own (the CRM's dashboard shell);
 * "Back to Super Admin" returns to the unchanged Super Admin dashboard. Nothing here changes the Super Admin's role: the database lets the Super Admin manage AI Studio
 * (projects, people, tasks, every report, the final approval of daily reports) and nobody from another department.
 *
 * Attendance and Meeting Requests are the CRM's own pages (the shell adds them to every menu); Attendance opens the register narrowed to AI Studio.
 */
export const AiStudioWorkspace: React.FC<{ onExit: () => void }> = ({ onExit }) => {
  const { user, logout } = useAuth();
  const { departments } = useDepartments();
  const { unreadCount } = useNotifications();
  const chatUnread = useChatNavBadge();
  const awaiting = useAwaitingFinal();
  const [page, setPage] = useRememberedPage<Page>('ai-studio-workspace', 'command', AI_STUDIO_WORKSPACE_PAGES);
  const [nonce, setNonce] = useState(0);
  const dept = departments.find(d => d.id === 'ai-studio');
  useOpenChatRequest(useCallback(() => setPage('chat'), []));
  useOpenAiStudioRequest(useCallback(d => { setNonce(n => n + 1); setPage(d.kind === 'task' ? 'tasks' : d.kind === 'project' || d.kind === 'releases' ? 'projects' : d.kind === 'weekly' ? 'weekly' : d.kind === 'kb-link' || d.kind === 'kb-learning' ? 'knowledge' : 'reports'); }, []));

  const items = [
    { id: 'command', label: 'Command Centre', icon: Radar },
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'projects', label: 'Projects', icon: FolderKanban },
    { id: 'leads', label: 'Team Leads', icon: UserCheck },
    { id: 'members', label: 'Team Members', icon: Users },
    { id: 'tasks', label: 'Tasks', icon: ListChecks },
    { id: 'reports', label: 'Daily Reports', icon: FileText, badge: awaiting },
    // (20270308000100) the Team Leads' weekly team reports, received as AI Studio's Department Head
    { id: 'weekly', label: 'Weekly Reports', icon: CalendarRange },
    // (20270508000200) the Super Admin is AI Studio's Department Head: the leave of the department, decided together with HR
    { id: 'leave', label: 'Leave Management', icon: CalendarDays },
    // (20270411000100) AI Studio has no Department Head: the Managing Director decides the Team Leads' performance (and that of members without a Team Lead)
    { id: 'performance', label: 'Performance', icon: Gauge },
    // (20270415002900) links to the documents and the learnings
    { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
    { ...CHAT_NAV, badge: chatUnread },
    { id: 'notifications', label: 'Notification Center', icon: Bell, badge: unreadCount }
  ];
  const groups: ShellNavGroup[] = groupNavItems(items, [
    { ids: ['command', 'overview', 'projects', 'leads', 'members', 'tasks', 'reports', 'weekly', 'leave', 'performance', 'knowledge'] },
    { label: 'Communication', ids: ['chat', 'notifications'] }
  ]);
  const key = `${page}-${nonce}`;
  return (
    <DashboardShell
      title="AI Studio"
      subtitle="Managed by the Managing Director"
      ariaLabel="AI Studio navigation"
      groups={groups}
      active={page}
      meetingsLabel="Meeting Requests"
      wallet={false}
      attendanceView={<Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}><AttendancePage hrView defaultDepartment={dept?.dbId ? { id: dept.dbId, name: dept.name } : undefined} /></Suspense>}
      onSelect={id => setPage(id as Page)}
      user={{ name: user?.name || 'Managing Director', role: 'Managing Director' }}
      onSignOut={() => void logout()}
      footerExtra={
        <button type="button" onClick={onExit} className={navStyles.item(false)}>
          <ArrowLeft className={navStyles.icon(false)} aria-hidden="true" /> Back to Managing Director
        </button>
      }
      topLeft={<div className="hidden lg:block text-sm text-slate-500">AI Studio · Department Head workspace</div>}
      topActions={<NotificationBell />}
      wide
      flush={page === 'chat'}
    >
      {page === 'command' && <CommandCentre key={key} />}
      {page === 'knowledge' && <KnowledgeBase key={key} />}
      {page === 'overview' && <AiStudioOverviewPage go={p => setPage(p === 'projects' ? 'projects' : p === 'team' ? 'members' : 'reports')} />}
      {page === 'projects' && <ProjectManagement key={key} role="ADMIN" />}
      {page === 'leads' && <AiStudioPeoplePage kind="LEAD" departmentSlug="ai-studio" />}
      {page === 'members' && <AiStudioPeoplePage kind="MEMBER" departmentSlug="ai-studio" />}
      {page === 'tasks' && <DepartmentTasks key={key} role="ADMIN" />}
      {page === 'reports' && <DepartmentReports key={key} role="ADMIN" />}
      {page === 'weekly' && <AdminWeeklyReports key={key} />}
      {page === 'leave' && <AiStudioLeave key={key} />}
      {page === 'performance' && (dept?.dbId
        ? <PerformanceWithScorecard key={key} role="ADMIN"><PerformanceApprovals departmentId={dept.dbId} title="Performance" subtitle="AI Studio's Team Leads, and Team Members without a Team Lead, are decided here." /></PerformanceWithScorecard>
        : <p role="status" className="p-8 text-sm text-slate-500">Loading the department…</p>)}
      {page === 'chat' && <ChatRoute />}
      {page === 'notifications' && <NotificationsPage onOpenItem={n => void openFromNotification(n)} />}
    </DashboardShell>
  );
};

export default AiStudioWorkspace;
