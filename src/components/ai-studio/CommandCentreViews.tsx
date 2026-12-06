import React from 'react';
import type { AiStudioPersonView, AiStudioProjectView } from '../../../shared/contracts';
import { AI_STUDIO_BLOCKER_CATEGORY_LABELS } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { Dialog, ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { openAiStudio } from './aiStudioEvents';
import { ghostBtn } from '../tasks/head/headParts';
import { dateText, useLoad } from './ui';
import { capacityLine, reportsLine, ROLE_WORDS, stageLine } from './commandCentreText';

/**
 * Phase 9b (20270414002700, plan §24, D8): the project view and the person view of the command centre, each read when it is opened.
 * Tickets are numbers only. A task opens itself (the workspace's Tasks page).
 */

const Fact: React.FC<{ label: string; value: React.ReactNode; alert?: boolean }> = ({ label, value, alert }) => (
  <div className="rounded-xl border border-slate-200 px-3 py-2">
    <dt className="text-[11px] font-semibold text-slate-500">{label}</dt>
    <dd className={`text-lg font-extrabold ${alert ? 'text-rose-700' : 'text-slate-900'}`}>{value}</dd>
  </div>
);
const Section: React.FC<{ title: string; children: React.ReactNode; testId?: string }> = ({ title, children, testId }) => (
  <section className="space-y-2" data-testid={testId}>
    <h3 className="text-sm font-extrabold text-slate-900">{title}</h3>
    {children}
  </section>
);
const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-sm text-slate-500">{children}</p>;
const TaskLink: React.FC<{ id: string; taskKey: string | null; title: string; detail: string }> = ({ id, taskKey, title, detail }) => (
  <li>
    <button type="button" className="block w-full min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-left hover:bg-slate-50" onClick={() => openAiStudio({ kind: 'task', id })}>
      <span className="block truncate text-sm font-semibold text-slate-900">{taskKey ? `${taskKey} · ${title}` : title}</span>
      <span className="block text-xs text-slate-500">{detail}</span>
    </button>
  </li>
);

export const ProjectView: React.FC<{ id: string; onClose: () => void }> = ({ id, onClose }) => {
  const load = useLoad<AiStudioProjectView | null>(() => aiStudioApi.projectView(id), [id]);
  const v = load.data;
  return (
    <Dialog title={v ? v.project.name : 'Project'} description={v ? [v.project.code, v.project.status.replace('_', ' ').toLowerCase()].filter(Boolean).join(' · ') : undefined} onClose={onClose} size="xl">
      <div className="space-y-5" data-testid="cc-project-view">
        {load.error && <ErrorBanner message={load.error} onRetry={load.reload} />}
        {load.loading && !v && <Spinner label="Loading the project…" />}
        {!load.loading && !load.error && v === null && <Empty>The project view is not switched on yet.</Empty>}
        {v && <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="cc-pv-facts">
            <Fact label="Open tasks" value={v.tasks.open} />
            <Fact label="Overdue" value={v.tasks.overdue} alert={v.tasks.overdue > 0} />
            <Fact label="Blocked" value={v.tasks.blocked} alert={v.tasks.blocked > 0} />
            <Fact label="Waiting on another task" value={v.tasks.waitingOnOthers} />
            <Fact label="Completed" value={v.tasks.completed} />
            <Fact label="Open tickets" value={`${v.tickets.open}${v.tickets.urgent ? ` (${v.tickets.urgent} urgent)` : ''}`} alert={v.tickets.urgent > 0} />
          </dl>
          <p className="text-sm text-slate-600" data-testid="cc-pv-stages">{stageLine(v.tasks.byStage)}{v.tasks.cancelled ? ` · ${v.tasks.cancelled} cancelled` : ''}</p>
          <div className="grid gap-x-6 gap-y-1 text-sm text-slate-700 sm:grid-cols-2" data-testid="cc-pv-about">
            <p><span className="text-slate-500">Owner:</span> {v.project.owner ?? 'not set'}</p>
            <p><span className="text-slate-500">Lead:</span> {v.project.lead ?? 'not set'}</p>
            <p><span className="text-slate-500">Started:</span> {v.project.startDate ? dateText(v.project.startDate) : 'not set'}</p>
            <p><span className="text-slate-500">Deadline:</span> {v.project.deadlineAt ? dateText(v.project.deadlineAt) : 'none'}</p>
            {v.project.businessObjective && <p className="sm:col-span-2"><span className="text-slate-500">Objective:</span> {v.project.businessObjective}</p>}
          </div>
          {v.project.repositoryLinks.length > 0 && (
            <Section title="Documentation and repositories" testId="cc-pv-links">
              <ul className="flex flex-wrap gap-2 text-sm">
                {v.project.repositoryLinks.map(l => <li key={l.url}><a className="text-blue-700 underline break-all" href={l.url} target="_blank" rel="noopener noreferrer">{l.label || l.url}</a></li>)}
              </ul>
            </Section>
          )}
          <div className="grid gap-5 lg:grid-cols-2">
            <Section title={`Overdue (${v.tasks.overdue})`} testId="cc-pv-overdue">
              {v.overdue.length ? <ul className="space-y-1.5">{v.overdue.map(t => <TaskLink key={t.id} {...t} detail={`Due ${dateText(t.dueDate)} · ${t.assignee ?? 'No assignee'}`} />)}</ul> : <Empty>Nothing overdue.</Empty>}
            </Section>
            <Section title={`Blocked (${v.tasks.blocked})`} testId="cc-pv-blocked">
              {v.blocked.length ? <ul className="space-y-1.5">{v.blocked.map(t => <TaskLink key={t.id} {...t}
                detail={`${AI_STUDIO_BLOCKER_CATEGORY_LABELS[t.category as keyof typeof AI_STUDIO_BLOCKER_CATEGORY_LABELS] ?? t.category} since ${dateText(t.since)} · ${t.assignee ?? 'No assignee'}`} />)}</ul> : <Empty>Nothing blocked.</Empty>}
            </Section>
            <Section title="Milestones" testId="cc-pv-milestones">
              {v.milestones.length ? (
                <ul className="space-y-1 text-sm">{v.milestones.map(m => (
                  <li key={m.id} className="flex justify-between gap-3"><span className="min-w-0 truncate">{m.title}</span>
                    <span className={m.late ? 'font-semibold text-rose-700' : 'text-slate-500'}>{m.status === 'DONE' ? 'Done' : m.targetDate ? `${m.late ? 'Late, ' : ''}${dateText(m.targetDate)}` : 'No date'}</span></li>))}
                </ul>) : <Empty>No milestone.</Empty>}
            </Section>
            <Section title="Releases" testId="cc-pv-releases">
              {v.releases.length ? (
                <ul className="space-y-1 text-sm">{v.releases.map(r => (
                  <li key={r.id} className="flex justify-between gap-3"><span>{r.version} · {r.environment.toLowerCase()}</span><span className="text-slate-500">{r.status.replace('_', ' ').toLowerCase()}</span></li>))}
                </ul>) : <Empty>No release yet.</Empty>}
            </Section>
          </div>
          <Section title={`People (${v.people.length})`} testId="cc-pv-people">
            {v.people.length ? <p className="text-sm text-slate-700">{v.people.map(p => `${p.name} (${ROLE_WORDS[p.role] ?? p.role})`).join(', ')}</p> : <Empty>Nobody on the project yet.</Empty>}
          </Section>
          <p className="text-[11px] text-slate-400">Tickets are shown as numbers only. Ticket details stay with the developers.</p>
        </>}
        <div className="flex justify-end"><button type="button" className={ghostBtn} onClick={onClose}>Close</button></div>
      </div>
    </Dialog>
  );
};

export const PersonView: React.FC<{ id: string; onClose: () => void }> = ({ id, onClose }) => {
  const load = useLoad<AiStudioPersonView | null>(() => aiStudioApi.personView(id), [id]);
  const v = load.data;
  return (
    <Dialog title={v ? v.person.name : 'Person'} description={v ? [ROLE_WORDS[v.person.role] ?? v.person.role, v.person.lead ? `Team Lead: ${v.person.lead}` : null, v.person.status === 'SUSPENDED' ? 'Suspended' : null].filter(Boolean).join(' · ') : undefined}
            onClose={onClose} size="xl">
      <div className="space-y-5" data-testid="cc-person-view">
        {load.error && <ErrorBanner message={load.error} onRetry={load.reload} />}
        {load.loading && !v && <Spinner label="Loading…" />}
        {!load.loading && !load.error && v === null && <Empty>The person view is not switched on yet.</Empty>}
        {v && <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="cc-ps-facts">
            <Fact label="Open tasks" value={v.tasks.open} />
            <Fact label="Overdue" value={v.tasks.overdue} alert={v.tasks.overdue > 0} />
            <Fact label="Blocked" value={v.tasks.blocked} alert={v.tasks.blocked > 0} />
            <Fact label="On hold" value={v.tasks.onHold} />
          </dl>
          <p className="text-sm text-slate-600">{stageLine(v.tasks.byStage)}</p>
          <p className={`text-sm font-semibold ${v.capacity.load === 'OVER' ? 'text-rose-700' : 'text-slate-700'}`} data-testid="cc-ps-capacity">{capacityLine(v.capacity)}</p>
          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Open tasks" testId="cc-ps-tasks">
              {v.openTasks.length ? <ul className="space-y-1.5">{v.openTasks.map(t => <TaskLink key={t.id} {...t}
                detail={[t.dueDate ? `${t.overdue ? 'Overdue, due' : 'Due'} ${dateText(t.dueDate)}` : 'No due date', t.project].filter(Boolean).join(' · ')} />)}</ul> : <Empty>No open task.</Empty>}
              {v.tasks.open > v.openTasks.length && <p className="text-xs text-slate-500">The first {v.openTasks.length} of {v.tasks.open}.</p>}
            </Section>
            <Section title="The last 30 days" testId="cc-ps-month">
              <dl className="space-y-1 text-sm">
                {[
                  ['Tasks completed', v.last30Days.completed], ['Code reviews done', v.last30Days.codeReviews], ['QA decisions', v.last30Days.qaDecisions],
                  ['Blockers raised', v.last30Days.blockersRaised], ['Ticket progress updates', v.last30Days.ticketUpdates],
                  ...(v.last30Days.weeklyReports !== null ? [['Weekly reports sent', v.last30Days.weeklyReports] as [string, number]] : [])
                ].map(([l, n]) => <div key={l} className="flex justify-between gap-3"><dt className="text-slate-600">{l}</dt><dd className="font-extrabold text-slate-900">{n}</dd></div>)}
                <div className="flex justify-between gap-3"><dt className="text-slate-600">Daily reports</dt><dd className="text-right font-semibold text-slate-900">{reportsLine(v.last30Days.dailyReports)}</dd></div>
              </dl>
            </Section>
            <Section title="Waiting for them" testId="cc-ps-waiting">
              <p className="text-sm text-slate-700">Code reviews: {v.waitingForThem.codeReviews}{v.waitingForThem.reportsToReview !== null ? ` · Daily reports to review: ${v.waitingForThem.reportsToReview}` : ''}</p>
            </Section>
            <Section title="Projects" testId="cc-ps-projects">
              {v.projects.length ? <p className="text-sm text-slate-700">{v.projects.map(p => p.name).join(', ')}</p> : <Empty>On no project.</Empty>}
            </Section>
            <Section title="Approved performance" testId="cc-ps-performance">
              {v.performance.length ? (
                <ul className="space-y-1 text-sm">{v.performance.map(r => (
                  <li key={r.id} className="flex justify-between gap-3"><span>{dateText(r.periodStart)} to {dateText(r.periodEnd)}</span>
                    <span className="font-semibold">{r.score ?? '-'}{r.rating ? ` · ${r.rating} of 5` : ''}</span></li>))}
                </ul>) : <Empty>No approved record yet.</Empty>}
            </Section>
          </div>
          <p className="text-[11px] text-slate-400">Attendance is on the Attendance page. Tickets are counted, never shown.</p>
        </>}
        <div className="flex justify-end"><button type="button" className={ghostBtn} onClick={onClose}>Close</button></div>
      </div>
    </Dialog>
  );
};
