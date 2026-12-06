import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileText, Home, ListTodo, ClipboardList, MessageCircle } from 'lucide-react';
import { DashboardShell } from '../../../src/components/layout/shell';
import { AiStudioHomePage } from '../../../src/components/ai-studio/AiStudioHome';
import './withAppFeedback';

/**
 * AI Studio Phase 1b: the Home page of a Team Member / Team Lead inside the real dashboard shell, with the phone tab bar (staging's mobileTabs). The API is answered
 * here like ai_studio_home (20270414000100) would: the numbers are fixed by the test. Every request is recorded in window.__calls; every card's
 * navigation is recorded in window.__went.
 */
const w = window as any;
w.__calls = [];
w.__went = [];
const json = (data: unknown, code = 200) => new Response(JSON.stringify(code < 400 ? { success: true, data } : { success: false, error: data }), { status: code, headers: { 'Content-Type': 'application/json' } });
const task = (id: string, title: string, over: Record<string, unknown> = {}) => ({ id, projectId: 'p1', projectName: 'AI CRM', title, description: null, priority: 'MEDIUM',
  status: 'IN_PROGRESS', progress: 40, dueDate: '2026-12-05', assignedAt: '2026-12-01T04:00:00Z', startedAt: null, completedAt: null, assigneeId: 'm1', assigneeName: 'Mohan',
  assignedById: 'l1', assignedByName: 'Lata', lastUpdateNote: null, lastUpdateAt: null, completionNote: null, attachments: [], overdue: true, ...over });
const HOME = (lead: boolean) => ({
  role: lead ? 'LEAD' : 'MEMBER', today: '2026-12-06',
  nextUp: { ...task('t1', 'Fix the login redirect', { priority: 'LOW' }), reason: 'Overdue by 1 day' },
  counts: { dueToday: 1, overdue: 2, onHold: 1, inProgress: 3, notStarted: 4, completedThisWeek: 5 },
  lists: { overdue: [task('t1', 'Fix the login redirect'), task('t2', 'Export button spacing')], dueToday: [task('t3', 'Write the release note', { overdue: false, dueDate: '2026-12-06' })],
           onHold: [task('t4', 'Payment webhook retry', { status: 'ON_HOLD', overdue: false, dueDate: null })] },
  dailyReport: { todayStatus: null, returned: 1, lastSubmittedDate: '2026-12-05' },
  tickets: { open: 2, needsMyAnswer: 1 },
  ...(lead ? { team: { members: 3, overdue: 4, onHold: 1, reportsToReview: 2, lastWeekStart: '2026-11-24', lastWeekStatus: null } } : {})
});
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const p = url.pathname.replace('/api/v1', '');
  w.__calls.push(p);
  if (p === '/ai-studio/home') return json(w.__mode === 'old-database' ? null : HOME(w.__mode === 'lead'));
  if (p === '/ai-studio/deadlines') return json({ serverNow: new Date().toISOString(), items: [] });
  if (p === '/ai-studio/tasks/t2') return json({ ...task('t2', 'Export button spacing'), canUpdate: false, canEdit: false, canDelete: false, reportCount: 0, history: [] });
  if (p.startsWith('/ai-studio/tasks/') && p.endsWith('/reports')) return json([]);
  return json({ code: 'NOT_FOUND', message: 'not in this test' }, 404);
};

const Dash: React.FC<{ lead: boolean }> = ({ lead }) => {
  const [page, setPage] = useState('overview');
  const tabs = [
    { id: 'overview', label: 'Home', icon: Home }, { id: 'my-tasks', label: 'Tasks', icon: ListTodo },
    { id: 'projects', label: 'Projects', icon: ClipboardList }, { id: 'daily-report', label: 'Reports', icon: FileText, badge: lead ? 2 : 0 },
    { id: 'chat', label: 'Chat', icon: MessageCircle, badge: 3 }
  ];
  return (
    <DashboardShell title="AI Studio" ariaLabel="AI Studio navigation" active={page} onSelect={setPage} user={{ name: 'Mohan Member', role: 'Team Member' }}
      onSignOut={() => undefined} reminders={false} wallet={false} wide mobileTabs={w.__noTabs ? undefined : tabs.map(t => ({ ...t, active: page === t.id }))}
      groups={[{ items: tabs.map(t => ({ id: t.id, label: t.label, icon: t.icon })) }]}>
      {page === 'overview' && <AiStudioHomePage name="Mohan Member" go={(pg, status) => { w.__went.push(status ? `${pg}:${status}` : pg); }}
        fallback={<p data-testid="old-overview">The earlier Overview</p>} />}
      {page !== 'overview' && <p data-testid="other-page">{page}<input aria-label="A field" /></p>}
    </DashboardShell>
  );
};
let root: ReturnType<typeof createRoot> | null = null;
w.mount = (mode: 'member' | 'lead' | 'old-database', noTabs = false) => {
  w.__mode = mode; w.__noTabs = noTabs; w.__calls = []; w.__went = [];
  root?.unmount(); document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  root.render(<Dash lead={mode === 'lead'} />);
};
