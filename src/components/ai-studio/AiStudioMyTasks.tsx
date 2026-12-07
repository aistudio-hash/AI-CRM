import React, { useEffect, useState } from 'react';
import type { AiStudioPerson, AiStudioProject, AiStudioTask } from '../../../shared/contracts';
import { AI_STUDIO_TASK_PERSON_ROLE_LABELS } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { PageTitle } from '../layout/shell';
import { ErrorBanner } from '../team-member/pipeline/shared';
import { Tabs } from '../tasks/head/headParts';
import { AssignTaskButton, AssignTaskDialog, TaskDialog, TaskList } from './AiStudioTasks';
import { TaskKey } from './TaskFields';
import { StageBadge } from './TaskStages';
import { BlockedBadge } from './TaskWork';
import { useAiStudioChanged } from './aiStudioEvents';
import { dateText, useLoad } from './ui';

type TaskTab = 'assigned' | 'ongoing' | 'team' | 'helping';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * My Tasks (Phase 1b): the person's own work in one place, moved here from the Projects page (Assigned Tasks, Ongoing Tasks, and for a Team Lead
 * Team Tasks with Assign task). Home's cards open it on a status (`initialStatus`); its address /my-tasks/<task id> opens that task (`openTaskId`).
 */
export const AiStudioMyTasks: React.FC<{ role: 'LEAD' | 'MEMBER'; initialStatus?: string; openTaskId?: string | null; onCloseTask?: () => void }> = ({ role, initialStatus, openTaskId, onCloseTask }) => {
  const [tab, setTab] = useState<TaskTab>('assigned');
  // Phase 2a: the address may carry the task's ID (/my-tasks/CRM-0142) instead of its uuid; the database finds it (only a task the person may see)
  const byKey = !!openTaskId && !UUID.test(openTaskId);
  const [resolved, setResolved] = useState<{ ref: string; id: string | null; error?: string } | null>(null);
  useEffect(() => {
    if (!byKey || !openTaskId) return;
    let live = true;
    aiStudioApi.resolveTask(openTaskId).then(
      r => { if (live) setResolved({ ref: openTaskId, id: r?.id ?? null, error: r ? undefined : `Task ${openTaskId} was not found.` }); },
      e => { if (live) setResolved({ ref: openTaskId, id: null, error: userMessage(e) }); }
    );
    return () => { live = false; };
  }, [byKey, openTaskId]);
  const openId = byKey ? (resolved?.ref === openTaskId ? resolved.id : undefined) : openTaskId;
  const [assigning, setAssigning] = useState(false);
  const [version, setVersion] = useState(0);
  const projects = useLoad<AiStudioProject[]>(() => aiStudioApi.projects(), [version]);
  const people = useLoad<AiStudioPerson[]>(() => (role === 'LEAD' ? aiStudioApi.people() : Promise.resolve([])), [role, version]);
  useAiStudioChanged(projects.reload);
  // 20270414000400: the tasks they help on (null on an older database: no tab)
  const helping = useLoad<AiStudioTask[] | null>(() => aiStudioApi.tasksHelping(), [version]);
  useAiStudioChanged(helping.reload);
  const list = projects.data ?? [];
  const tabs: { id: TaskTab; label: string }[] = [{ id: 'assigned', label: 'Assigned Tasks' }, { id: 'ongoing', label: 'Ongoing Tasks' }, ...(role === 'LEAD' ? [{ id: 'team' as const, label: 'Team Tasks' }] : []),
    ...(helping.data && helping.data.length ? [{ id: 'helping' as const, label: `Helping on (${helping.data.length})` }] : [])];
  return (
    <div className="space-y-6">
      <PageTitle
        title="My Tasks"
        subtitle={role === 'LEAD' ? 'Your own tasks and the tasks of your team.' : 'The tasks assigned to you, on every project.'}
        actions={role === 'LEAD' ? <AssignTaskButton onClick={() => setAssigning(true)} /> : undefined}
      />
      {projects.error && <ErrorBanner message={projects.error} onRetry={projects.reload} />}
      <Tabs<TaskTab> label="My task views" value={tab} options={tabs} onChange={setTab} />
      {byKey && resolved?.ref === openTaskId && resolved.error && <ErrorBanner message={resolved.error} />}
      {tab === 'assigned' && openId !== undefined && (
        <TaskList key={openId ?? 'list'} scope="mine" projects={list} emptyText="No task has been assigned to you yet." initialStatus={initialStatus} initialOpenId={openId} onCloseTask={onCloseTask} />
      )}
      {tab === 'ongoing' && <TaskList scope="ongoing" projects={list} emptyText="You have no ongoing task. Start one from Assigned Tasks." />}
      {tab === 'team' && <TaskList scope="team" projects={list} emptyText="Your team has no task yet. Assign one to a Team Member." />}
      {tab === 'helping' && <HelpingList tasks={helping.data ?? []} error={helping.error} onRetry={helping.reload} />}
      {assigning && <AssignTaskDialog role="LEAD" projects={list} people={people.data ?? []} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); setVersion(v => v + 1); setTab('team'); }} />}
    </div>
  );
};

/** 20270414000400: the tasks the person is a contributor, code reviewer or QA reviewer of (not assigned to them). */
const HelpingList: React.FC<{ tasks: AiStudioTask[]; error: string; onRetry: () => void }> = ({ tasks, error, onRetry }) => {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="space-y-2" data-testid="ai-helping-list">
      {error && <ErrorBanner message={error} onRetry={onRetry} />}
      {!tasks.length && !error && <p className="text-sm text-slate-500">You are not helping on any task.</p>}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
        {tasks.map(t => (
          <li key={t.id}>
            <button type="button" className="w-full text-left px-4 py-3 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" onClick={() => setOpenId(t.id)}>
              <div className="flex flex-wrap items-center gap-2">
                {t.taskKey ? <TaskKey value={t.taskKey} /> : null}
                <span className="font-semibold text-slate-900">{t.title}</span>
                {t.taskType && t.devStage ? <StageBadge stage={t.devStage} /> : null}
                <BlockedBadge blocked={t.blocked} />
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {t.projectName} · {t.assigneeName}'s task · you are {(t.myTaskRoles ?? []).map(r => AI_STUDIO_TASK_PERSON_ROLE_LABELS[r].toLowerCase()).join(' and ')}
                {t.dueDate ? ` · due ${dateText(t.dueDate)}` : ''}
              </div>
            </button>
          </li>
        ))}
      </ul>
      {openId && <TaskDialog id={openId} onClose={() => setOpenId(null)} onChanged={onRetry} />}
    </div>
  );
};

export default AiStudioMyTasks;
