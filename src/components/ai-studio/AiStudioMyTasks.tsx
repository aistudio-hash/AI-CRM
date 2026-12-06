import React, { useState } from 'react';
import type { AiStudioPerson, AiStudioProject } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { PageTitle } from '../layout/shell';
import { ErrorBanner } from '../team-member/pipeline/shared';
import { Tabs } from '../tasks/head/headParts';
import { AssignTaskButton, AssignTaskDialog, TaskList } from './AiStudioTasks';
import { useAiStudioChanged } from './aiStudioEvents';
import { useLoad } from './ui';

type TaskTab = 'assigned' | 'ongoing' | 'team';

/**
 * My Tasks (Phase 1b): the person's own work in one place, moved here from the Projects page (Assigned Tasks, Ongoing Tasks, and for a Team Lead
 * Team Tasks with Assign task). Home's cards open it on a status (`initialStatus`); its address /my-tasks/<task id> opens that task (`openTaskId`).
 */
export const AiStudioMyTasks: React.FC<{ role: 'LEAD' | 'MEMBER'; initialStatus?: string; openTaskId?: string | null; onCloseTask?: () => void }> = ({ role, initialStatus, openTaskId, onCloseTask }) => {
  const [tab, setTab] = useState<TaskTab>('assigned');
  const [assigning, setAssigning] = useState(false);
  const [version, setVersion] = useState(0);
  const projects = useLoad<AiStudioProject[]>(() => aiStudioApi.projects(), [version]);
  const people = useLoad<AiStudioPerson[]>(() => (role === 'LEAD' ? aiStudioApi.people() : Promise.resolve([])), [role, version]);
  useAiStudioChanged(projects.reload);
  const list = projects.data ?? [];
  const tabs: { id: TaskTab; label: string }[] = [{ id: 'assigned', label: 'Assigned Tasks' }, { id: 'ongoing', label: 'Ongoing Tasks' }, ...(role === 'LEAD' ? [{ id: 'team' as const, label: 'Team Tasks' }] : [])];
  return (
    <div className="space-y-6">
      <PageTitle
        title="My Tasks"
        subtitle={role === 'LEAD' ? 'Your own tasks and the tasks of your team.' : 'The tasks assigned to you, on every project.'}
        actions={role === 'LEAD' ? <AssignTaskButton onClick={() => setAssigning(true)} /> : undefined}
      />
      {projects.error && <ErrorBanner message={projects.error} onRetry={projects.reload} />}
      <Tabs<TaskTab> label="My task views" value={tab} options={tabs} onChange={setTab} />
      {tab === 'assigned' && <TaskList scope="mine" projects={list} emptyText="No task has been assigned to you yet." initialStatus={initialStatus} initialOpenId={openTaskId} onCloseTask={onCloseTask} />}
      {tab === 'ongoing' && <TaskList scope="ongoing" projects={list} emptyText="You have no ongoing task. Start one from Assigned Tasks." />}
      {tab === 'team' && <TaskList scope="team" projects={list} emptyText="Your team has no task yet. Assign one to a Team Member." />}
      {assigning && <AssignTaskDialog role="LEAD" projects={list} people={people.data ?? []} onClose={() => setAssigning(false)} onDone={() => { setAssigning(false); setVersion(v => v + 1); setTab('team'); }} />}
    </div>
  );
};

export default AiStudioMyTasks;
