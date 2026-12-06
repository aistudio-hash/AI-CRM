import React, { useState } from 'react';
import { AlertTriangle, ArrowRight, CalendarClock, FileText, LifeBuoy, PauseCircle, Users, type LucideIcon } from 'lucide-react';
import { AI_STUDIO_REPORT_STATUS_LABELS, type AiStudioHome, type AiStudioTask } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { PageTitle } from '../layout/shell';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, ghostBtn, primaryBtn } from '../tasks/head/headParts';
import { TaskDialog } from './AiStudioTasks';
import { ProjectDeadlines } from './DeadlineClock';
import { useAiStudioChanged } from './aiStudioEvents';
import { PriorityBadge, ProgressBar, TaskStatusBadge, dateText, useLoad } from './ui';

/** Where a card on Home leads: a page of the dashboard, and for My Tasks the status filter to start with. */
export type HomeGo = (page: 'my-tasks' | 'daily-report' | 'raise-issue' | 'weekly-report' | 'projects', status?: string) => void;

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

type ListKey = 'overdue' | 'dueToday' | 'onHold';
const LIST_TITLE: Record<ListKey, string> = { overdue: 'Overdue', dueToday: 'Due today', onHold: 'On hold' };

/**
 * Home of an AI Studio Team Member and Team Lead (Phase 1b): what to do next, from one database call (ai_studio_home). Every number is counted by the
 * database from the person's own records; every card leads to the list behind it. On a database without migration 20270412000200 the earlier
 * Overview (`fallback`) is shown instead.
 */
export const AiStudioHomePage: React.FC<{ go: HomeGo; fallback: React.ReactNode; name?: string }> = ({ go, fallback, name }) => {
  const { data, error, loading, reload } = useLoad<AiStudioHome | null>(() => aiStudioApi.home(), []);
  useAiStudioChanged(reload);
  const [list, setList] = useState<ListKey>('overdue');
  const [openId, setOpenId] = useState<string | null>(null);
  if (!loading && !error && data === null) return <>{fallback}</>;
  const first = (name || '').split(' ')[0];
  return (
    <div className="space-y-6">
      <PageTitle title={`${greeting()}${first ? `, ${first}` : ''}`} subtitle="What needs you today, from your own tasks, reports and tickets." />
      {error && <ErrorBanner message={error} onRetry={reload} />}
      {loading && !data && <Spinner label="Loading your home…" />}
      {data && (
        <>
          <NextUp task={data.nextUp} onOpen={setOpenId} onAll={() => go('my-tasks')} />
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3" role="group" aria-label="Your tasks">
            <Tile label="Overdue" value={data.counts.overdue} tone={data.counts.overdue ? 'red' : 'neutral'} pressed={list === 'overdue'} onClick={() => setList('overdue')} testId="home-overdue" />
            <Tile label="Due today" value={data.counts.dueToday} tone={data.counts.dueToday ? 'amber' : 'neutral'} pressed={list === 'dueToday'} onClick={() => setList('dueToday')} testId="home-due-today" />
            <Tile label="On hold" value={data.counts.onHold} tone="neutral" pressed={list === 'onHold'} onClick={() => setList('onHold')} testId="home-on-hold" />
            <Tile label="In progress" value={data.counts.inProgress} tone="blue" onClick={() => go('my-tasks', 'IN_PROGRESS')} testId="home-in-progress" />
            <Tile label="Not started" value={data.counts.notStarted} tone="neutral" onClick={() => go('my-tasks', 'ASSIGNED')} testId="home-not-started" />
            <Tile label="Done this week" value={data.counts.completedThisWeek} tone="green" onClick={() => go('my-tasks', 'COMPLETED')} testId="home-done" />
          </div>
          <div className="grid lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2">
              <CardHead title={LIST_TITLE[list]} hint="Up to five; the whole list is in My Tasks."
                right={<button type="button" onClick={() => go('my-tasks')} className="text-xs font-bold text-blue-600 hover:underline">All my tasks</button>} />
              <TaskLines tasks={data.lists[list]} empty={list === 'overdue' ? 'Nothing overdue.' : list === 'dueToday' ? 'Nothing due today.' : 'No task on hold.'} onOpen={setOpenId} />
            </Card>
            <div className="space-y-4">
              <DailyReportCard data={data} go={go} />
              <TicketsCard data={data} go={go} />
            </div>
          </div>
          {data.team && <TeamStrip team={data.team} go={go} />}
          <ProjectDeadlines canSet={false} onManage={() => go('projects')} />
        </>
      )}
      {openId && <TaskDialog id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  );
};

const TONE: Record<'red' | 'amber' | 'blue' | 'green' | 'neutral', string> = {
  red: 'text-rose-700', amber: 'text-amber-700', blue: 'text-blue-700', green: 'text-emerald-700', neutral: 'text-slate-900'
};

const Tile: React.FC<{ label: string; value: number; tone: keyof typeof TONE; onClick: () => void; pressed?: boolean; testId?: string }> = ({ label, value, tone, onClick, pressed, testId }) => (
  <button type="button" onClick={onClick} aria-pressed={pressed} data-testid={testId}
    className={`text-left bg-white rounded-2xl border p-4 min-h-[44px] transition-colors hover:border-blue-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${pressed ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200'}`}>
    <span className="block text-[13px] font-semibold text-slate-500">{label}</span>
    <span className={`block mt-1 text-[28px] leading-none font-extrabold ${TONE[tone]}`}>{value}</span>
  </button>
);

const NextUp: React.FC<{ task: AiStudioHome['nextUp']; onOpen: (id: string) => void; onAll: () => void }> = ({ task, onOpen, onAll }) => (
  <Card className="p-5" label="Next up">
    <div className="flex flex-wrap items-start gap-3" data-testid="home-next-up">
      <CalendarClock className="w-6 h-6 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-bold uppercase tracking-[0.04em] text-slate-500">Next up</div>
        {task ? (
          <>
            <div className="mt-1 text-lg font-extrabold text-slate-900 break-words">{task.title}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{task.projectName}</span><PriorityBadge priority={task.priority} /><TaskStatusBadge status={task.status} />
              {task.dueDate && <span className={task.overdue ? 'font-bold text-rose-700' : ''}>Due {dateText(task.dueDate)}</span>}
            </div>
            <p className="mt-2 text-sm font-semibold text-slate-700" data-testid="home-next-reason">{task.reason}</p>
            <div className="mt-2 max-w-sm"><ProgressBar value={task.progress} label={`${task.title}: ${task.progress}% done`} /></div>
          </>
        ) : <p className="mt-1 text-sm text-slate-600">Nothing waiting: no open task that is not on hold.</p>}
      </div>
      <div className="flex gap-2">
        {task && <button type="button" className={primaryBtn} onClick={() => onOpen(task.id)}>Open task</button>}
        <button type="button" className={ghostBtn} onClick={onAll}>My tasks</button>
      </div>
    </div>
    <p className="mt-3 text-xs text-slate-500">Chosen as: overdue first, then due today, then priority, then work already started. Tasks on hold are not chosen.</p>
  </Card>
);

const TaskLines: React.FC<{ tasks: AiStudioTask[]; empty: string; onOpen: (id: string) => void }> = ({ tasks, empty, onOpen }) => (
  tasks.length === 0 ? <p className="px-5 pb-6 text-sm text-slate-500">{empty}</p> : (
    <ul className="divide-y divide-slate-100">
      {tasks.map(t => (
        <li key={t.id}>
          <button type="button" onClick={() => onOpen(t.id)} className="w-full text-left px-5 py-3 flex flex-wrap items-center gap-x-3 gap-y-1 hover:bg-slate-50 min-h-[44px]">
            <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-slate-900 truncate">{t.title}</span><span className="block text-xs text-slate-500">{t.projectName}</span></span>
            <PriorityBadge priority={t.priority} /><TaskStatusBadge status={t.status} />
            <span className={`text-xs font-bold ${t.overdue ? 'text-rose-700' : 'text-slate-600'}`}>{t.dueDate ? dateText(t.dueDate) : 'No deadline'}</span>
          </button>
        </li>
      ))}
    </ul>
  )
);

const DailyReportCard: React.FC<{ data: AiStudioHome; go: HomeGo }> = ({ data, go }) => {
  const dr = data.dailyReport;
  const written = dr.todayStatus && dr.todayStatus !== 'DRAFT';
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2"><FileText className="w-5 h-5 text-blue-600" aria-hidden="true" /><h3 className="font-extrabold text-slate-900">Daily report</h3></div>
      <p className="mt-2 text-sm text-slate-700" data-testid="home-report-today">Today: <strong>{dr.todayStatus ? AI_STUDIO_REPORT_STATUS_LABELS[dr.todayStatus] : 'Not written yet'}</strong></p>
      {dr.returned > 0 && <p className="mt-1 text-sm font-semibold text-rose-700"><AlertTriangle className="inline w-4 h-4 mr-1" aria-hidden="true" />{dr.returned} returned to you</p>}
      {dr.lastSubmittedDate && <p className="mt-1 text-xs text-slate-500">Last sent: {dateText(dr.lastSubmittedDate)}</p>}
      <button type="button" className={`${written ? ghostBtn : primaryBtn} mt-3`} onClick={() => go('daily-report')}>{written ? 'Open daily reports' : 'Write today\'s report'}</button>
    </Card>
  );
};

const TicketsCard: React.FC<{ data: AiStudioHome; go: HomeGo }> = ({ data, go }) => (
  <Card className="p-5">
    <div className="flex items-center gap-2"><LifeBuoy className="w-5 h-5 text-blue-600" aria-hidden="true" /><h3 className="font-extrabold text-slate-900">My tickets</h3></div>
    <p className="mt-2 text-sm text-slate-700" data-testid="home-tickets">{data.tickets.open} open{data.tickets.needsMyAnswer ? `, ${data.tickets.needsMyAnswer} waiting for your answer` : ''}</p>
    <button type="button" className={`${ghostBtn} mt-3`} onClick={() => go('raise-issue')}>Raise an Issue</button>
  </Card>
);

const WEEKLY_LABEL: Record<string, string> = { DRAFT: 'Draft, not sent', SUBMITTED: 'Sent', RETURNED: 'Returned to you', ACKNOWLEDGED: 'Acknowledged' };

const TeamStrip: React.FC<{ team: NonNullable<AiStudioHome['team']>; go: HomeGo }> = ({ team, go }) => (
  <Card>
    <CardHead title="My team" hint={`${team.members} Team Member${team.members === 1 ? '' : 's'}`} />
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-5 pb-5">
      <TeamLink icon={AlertTriangle} label="Team tasks overdue" value={String(team.overdue)} onClick={() => go('my-tasks')} testId="home-team-overdue" />
      <TeamLink icon={PauseCircle} label="Team tasks on hold" value={String(team.onHold)} onClick={() => go('my-tasks', 'ON_HOLD')} />
      <TeamLink icon={FileText} label="Reports waiting for you" value={String(team.reportsToReview)} onClick={() => go('daily-report')} testId="home-team-reports" />
      <TeamLink icon={Users} label={`Weekly report, week of ${dateText(team.lastWeekStart)}`} value={team.lastWeekStatus ? WEEKLY_LABEL[team.lastWeekStatus] ?? team.lastWeekStatus : 'Not written'} onClick={() => go('weekly-report')} />
    </div>
  </Card>
);

const TeamLink: React.FC<{ icon: LucideIcon; label: string; value: string; onClick: () => void; testId?: string }> = ({ icon: Icon, label, value, onClick, testId }) => (
  <button type="button" onClick={onClick} data-testid={testId} className="text-left rounded-xl border border-slate-200 p-3 hover:border-blue-300 min-h-[44px] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
    <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><Icon className="w-4 h-4" aria-hidden="true" />{label}</span>
    <span className="mt-1 flex items-center gap-1 text-base font-extrabold text-slate-900">{value}<ArrowRight className="w-4 h-4 text-slate-400" aria-hidden="true" /></span>
  </button>
);

export default AiStudioHomePage;
