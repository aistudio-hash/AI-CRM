import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import {
  AI_STUDIO_PRIORITIES,
  type AiStudioAssignees,
  type AiStudioPerson,
  type AiStudioProject,
  type AiStudioRole,
  type AiStudioTask,
  type AiStudioTaskDetail,
  type AiStudioTaskPage
} from '../../../shared/contracts';
import { AI_STUDIO_BLOCKER_CATEGORY_LABELS, AI_STUDIO_LINK_LABELS, AI_STUDIO_TASK_PERSON_ROLE_LABELS, aiStudioTaskCreateFullSchema, aiStudioTaskCreateSchema, aiStudioTaskEditSchema, aiStudioTaskUpdateSchema } from '../../../shared/validation';
import { aiStudioApi, type AiStudioTaskForm, type AiStudioTasksFilter } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { confirmTaskDeletion, countLine } from '../../lib/taskDeletion';
import { toast } from '../../lib/feedback/feedbackStore';
import { Dialog, ErrorBanner, Field, Pager, Spinner } from '../team-member/pipeline/shared';
import { Card, ghostBtn, fieldCls, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { AssigneePicker, CrossTeamBadge, WorkloadSummary } from './AssigneePicker';
import { notifyAiStudioChanged, usePendingAiStudio, useAiStudioChanged } from './aiStudioEvents';
import { TaskReportsPanel } from './TaskReportsPanel';
import { ReassignForm, StageActions, StageBadge, StageTrack, stageLabel } from './TaskStages';
import { AssignBacklogDialog } from './BacklogDialogs';
import { BlockedBadge, TaskWork } from './TaskWork';
import { TaskLinks } from './TaskLinks';
import { TaskTickets } from './TaskTickets';
import { TaskPlan } from './TaskPlan';
import { TaskReview } from './TaskReview';
import { TaskSignoff } from './TaskSignoff';
import { CancelTaskForm, CancelledBanner } from './TaskCancel';
import { cancelHistoryLabel } from './taskCancelText';
import { TaskTests } from './TaskTests';
import { HandoverDetails, TaskHandover } from './TaskHandover';
import { TaskLearnings } from './KnowledgeBase';
import { planChange } from './planText';
import { TaskDetailsForm, TaskFieldsEditor, TaskFieldsView, TaskKey, emptyTaskFields, newRequestId, taskFieldsPayload, type TaskFieldsDraft } from './TaskFields';
import { PRIORITY_LABELS, PriorityBadge, ProgressBar, TASK_STATUS_LABELS, TableWrap, TaskStatusBadge, dateText, dateTimeText, tdCls, thCls, todayIso, useLoad } from './ui';
import { Paged } from '../common/Paged';

const linkLines = (text: string) => text.split('\n').map(l => l.trim()).filter(Boolean);

/** The people a task can go to, for the picker: those on the chosen project (a Team Lead: their own Team Members only). */
export function assignablePeople(people: AiStudioPerson[], projectId: string, role: AiStudioRole): AiStudioPerson[] {
  return people.filter(p => p.status === 'ACTIVE' && p.projects.some(x => x.id === projectId) && (role === 'LEAD' ? p.role === 'TEAM_MEMBER' : p.role !== 'DEPARTMENT_HEAD'));
}

/**
 * Delete straight from a task row (20270225000100), shown when the list said canDelete: the Team Lead's own members' tasks, the Department Head's and the
 * Managing Director's AI Studio tasks. It reads the task once for the confirmation (what goes with it) and deletes through the same API, checked again.
 */
export async function deleteAiStudioTaskFromList(id: string): Promise<boolean> {
  let task: AiStudioTaskDetail;
  try { task = await aiStudioApi.task(id); } catch (e) { toast.error(userMessage(e)); return false; }
  if (!task.canDelete) { toast.error('This task can no longer be deleted.'); return false; }
  const done = await confirmTaskDeletion({
    title: task.title, assigneeName: task.assigneeName, status: TASK_STATUS_LABELS[task.status] ?? task.status, dueDate: task.dueDate ? dateText(task.dueDate) : null,
    alsoRemoved: [countLine(task.history.length, 'history entry', 'history entries'), countLine(task.reportCount, 'daily report entry', 'daily report entries')],
    run: () => aiStudioApi.deleteTask(task.id)
  });
  if (!done) return false;
  toast.success(`Task deleted: ${task.title}`);
  notifyAiStudioChanged();
  return true;
}

/** One task in full: its details, the progress history, and (when the database says so) the forms to update it or change it. */
export const TaskDialog: React.FC<{ id: string; onClose: () => void; onChanged?: () => void }> = ({ id: openedId, onClose, onChanged }) => {
  // 20270414000500: a linked task or a subtask opens in the same window; "Back" returns to the one before
  const [trail, setTrail] = useState<string[]>([]);
  const id = trail.length ? trail[trail.length - 1] : openedId;
  const { data: loaded, error, reload } = useLoad<AiStudioTaskDetail>(() => aiStudioApi.task(id), [id]);
  const task = loaded && loaded.id === id ? loaded : null;
  const [mode, setMode] = useState<'view' | 'update' | 'edit' | 'details' | 'reassign' | 'cancel'>('view');
  const [giving, setGiving] = useState(false);
  const openTask = (next: string) => { if (next !== id) { setTrail(t => [...t, next]); setMode('view'); } };
  const back = () => { setTrail(t => t.slice(0, -1)); setMode('view'); };
  const changed = () => { notifyAiStudioChanged(); onChanged?.(); reload(); setMode('view'); };
  // 20270414000400: a checklist tick, a blocker or a note keeps the window as it is
  const workChanged = () => { notifyAiStudioChanged(); onChanged?.(); reload(); };
  // Delete: shown only when the database says so (the Team Lead who gave it, the Department Head); the delete is checked there again
  const remove = async () => {
    if (!task?.canDelete) return;
    const done = await confirmTaskDeletion({
      title: task.title, assigneeName: task.assigneeName, status: TASK_STATUS_LABELS[task.status] ?? task.status, dueDate: task.dueDate ? dateText(task.dueDate) : null,
      alsoRemoved: [countLine(task.history.length, 'history entry', 'history entries'), countLine(task.reportCount, 'daily report entry', 'daily report entries')],
      run: () => aiStudioApi.deleteTask(task.id)
    });
    if (!done) return;
    toast.success(`Task deleted: ${task.title}`);
    notifyAiStudioChanged();
    onChanged?.();
    onClose();
  };
  // Escape inside the delete confirmation closes only the confirmation
  const close = () => { if (!document.querySelector('[data-testid="app-dialog-layer"]')) onClose(); };
  return (
    <Dialog title={task?.title ?? 'Task'} description={task ? `${task.taskKey ? `${task.taskKey} · ` : ''}${task.projectName} · ${task.assigneeId ? `assigned to ${task.assigneeName}` : 'in the backlog, not assigned yet'}` : undefined} onClose={close} wide>
      {error && <ErrorBanner message={error} onRetry={reload} />}
      {!task && !error && <Spinner label="Loading the task…" />}
      {trail.length > 0 && <button type="button" className={`${ghostBtn} mb-3`} onClick={back} data-testid="task-back">← Back to the previous task</button>}
      {task && (
        <div className="space-y-5">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <Info label="Status"><TaskStatusBadge status={task.status} /></Info>
            <Info label="Priority"><PriorityBadge priority={task.priority} /></Info>
            <Info label="Assigned on">{dateText(task.assignedAt)} {task.assignedByName ? `by ${task.assignedByName}` : ''}</Info>
            <Info label="Deadline"><span className={task.overdue ? 'text-rose-700 font-bold' : ''}>{dateText(task.dueDate)}{task.overdue ? ' · overdue' : ''}</span></Info>
          </div>
          {task.assignmentType ? (
            <div className="grid sm:grid-cols-3 gap-3 text-sm rounded-lg border border-slate-200 bg-slate-50/60 p-3" data-testid="task-ownership">
              <Info label="Assignment">{task.assignmentType === 'CROSS_TEAM' ? <CrossTeamBadge /> : 'My team'}</Info>
              <Info label="Project-owning team">{task.ownerTeam ?? '-'}</Info>
              <Info label="Employee's team">{task.assigneeTeam ?? '-'}{task.assigneeTeamAtAssignment && task.assigneeTeamAtAssignment !== task.assigneeTeam ? <span className="block text-xs text-slate-500">At assignment: {task.assigneeTeamAtAssignment}</span> : null}</Info>
            </div>
          ) : null}
          {/* 20270415002300: a cancelled task says why, and who may restores it */}
          {task.cancelled && mode === 'view' && <CancelledBanner task={task} onDone={changed} />}
          {/* 20270414000300: a typed task goes through its type's stages; the buttons are the moves the database allows this person now */}
          {task.devStage && task.stagePath ? (
            <div className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="task-stages">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500">Stage <StageBadge stage={task.devStage} />{task.reopenCount ? <span className="text-amber-700">Reopened {task.reopenCount}×</span> : null}<BlockedBadge blocked={task.blocked} /></div>
              <StageTrack path={task.stagePath} current={task.devStage} />
              {mode === 'view' && <StageActions task={task} onDone={changed} />}
            </div>
          ) : null}
          {/* Phase 11: the sections of a cancelled task show what was done and offer nothing (readOnly); the database refuses changes anyway */}
          {/* 20270414001300: code review in rounds (shown only for a type that has it, or once something was submitted) */}
          {mode === 'view' && task.taskType && <TaskReview taskId={task.id} version={task.version ?? null} onChanged={workChanged} readOnly={!!task.cancelled} />}
          {/* 20270414001400: the test plan and its results (developer-submitted or verified by QA) */}
          {mode === 'view' && task.taskType && <TaskTests taskId={task.id} taskType={task.taskType} version={task.version ?? null} onChanged={workChanged} readOnly={!!task.cancelled} />}
          {/* 20270414001600: the QA decision, the completion and the definition of done */}
          {mode === 'view' && task.taskType && <TaskSignoff taskId={task.id} version={task.version ?? null} onChanged={workChanged} readOnly={!!task.cancelled} />}
          <div><div className="text-xs font-semibold text-slate-500 mb-1">Progress</div><ProgressBar value={task.progress} /></div>
          {mode !== 'details' && <TaskFieldsView task={task} />}
          {task.description && <div><div className="text-xs font-semibold text-slate-500 mb-1">Description</div><p className="text-sm text-slate-700 whitespace-pre-wrap">{task.description}</p></div>}
          {task.completionNote && <div><div className="text-xs font-semibold text-slate-500 mb-1">Completion details</div><p className="text-sm text-slate-700 whitespace-pre-wrap">{task.completionNote}</p></div>}
          {task.attachments.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-1">Attachments</div>
              <ul className="space-y-1">
                {task.attachments.map(a => <li key={a}><a href={a} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:underline break-all">{a}</a></li>)}
              </ul>
            </div>
          )}
          {mode === 'view' && <TaskLinks task={task} onChanged={workChanged} onOpenTask={openTask} />}
          {mode === 'view' && <TaskTickets taskId={task.id} />}
          {mode === 'view' && <TaskPlan taskId={task.id} onChanged={workChanged} readOnly={!!task.cancelled} />}
          {mode === 'view' && <TaskWork task={task} onChanged={workChanged} />}
          {mode === 'view' && <TaskHandover task={task} onChanged={workChanged} />}
          {mode === 'view' && <TaskLearnings task={task} />}
          {mode === 'view' && (task.canUpdate || task.canEdit || task.canDelete || task.canReassign || task.canCancel) && (
            <div className="flex flex-wrap gap-2">
              {task.canUpdate && <button type="button" className={primaryBtn} onClick={() => setMode('update')}>Update progress</button>}
              {task.canEdit && <button type="button" className={ghostBtn} onClick={() => setMode('edit')}>Edit task / deadline</button>}
              {/* 20270414001200: an item nobody has is given from the backlog; a task with an assignee is reassigned */}
              {task.canReassign && (task.assigneeId
                ? <button type="button" className={ghostBtn} onClick={() => setMode('reassign')} data-testid="ai-task-reassign">Reassign</button>
                : <button type="button" className={primaryBtn} onClick={() => setGiving(true)} data-testid="ai-task-give">Give to…</button>)}
              {/* 20270414000200: only when the database sends the version (an older one has no structured fields) */}
              {task.canEdit && task.version != null && task.status !== 'COMPLETED' && <button type="button" className={ghostBtn} onClick={() => setMode('details')} data-testid="ai-task-edit-details">Edit details</button>}
              {/* 20270415002300 (D14): a task that will not be done is cancelled with a reason; Delete stays for a task made by mistake */}
              {task.canCancel && <button type="button" className={ghostBtn} onClick={() => setMode('cancel')} data-testid="ai-task-cancel">Cancel task</button>}
              {task.canDelete && (
                <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 sm:ml-auto"
                  onClick={() => void remove()} data-testid="ai-task-delete">
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete task
                </button>
              )}
            </div>
          )}
          {mode === 'update' && <UpdateForm task={task} onCancel={() => setMode('view')} onDone={changed} />}
          {mode === 'edit' && <EditForm task={task} onCancel={() => setMode('view')} onDone={changed} />}
          {mode === 'details' && <TaskDetailsForm task={task} onCancel={() => setMode('view')} onDone={changed} />}
          {mode === 'reassign' && <ReassignForm task={task} onCancel={() => setMode('view')} onDone={changed} />}
          {mode === 'cancel' && <CancelTaskForm task={task} onCancel={() => setMode('view')} onDone={changed} />}
          {giving && <AssignBacklogDialog projectId={task.projectId} card={{ id: task.id, version: task.version ?? null, title: task.title, taskKey: task.taskKey ?? null }} onClose={() => setGiving(false)} onAssigned={() => { setGiving(false); workChanged(); }} />}
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 mb-2">History</h3>
            <Paged items={task.history} noun="entries">{rows => (
            <ol className="space-y-2">
              {rows.map(h => (
                <li key={h.id} className="text-sm border-l-2 border-slate-200 pl-3">
                  <div className="font-semibold text-slate-800">
                    {h.kind === 'ASSIGNED' ? 'Assigned' : h.kind === 'EDITED' ? personChange(h.details) ?? linkChange(h.details) ?? planChange(h.details) ?? 'Task changed'
                      : h.kind === 'BLOCKER' ? blockerLabel(h.details)
                      : h.kind === 'CONTRIBUTION' ? 'Note'
                      : h.kind === 'HANDOVER' ? `Handover${h.details && typeof h.details.agent === 'string' ? ` · ${h.details.agent}` : ''}`
                      : h.kind === 'STAGE' ? `${stageLabel(h.stageFrom)} → ${stageLabel(h.stageTo)}`
                      : h.kind === 'REOPENED' ? `Reopened · ${stageLabel(h.stageFrom)} → ${stageLabel(h.stageTo)}`
                      : h.kind === 'CANCELLED' ? cancelHistoryLabel(h.details, h.stageFrom, h.stageTo)
                      : h.kind === 'REASSIGNED' ? `Reassigned${h.details && typeof h.details.from === 'string' && typeof h.details.to === 'string' ? ` · ${h.details.from} → ${h.details.to}` : ''}`
                      : `${TASK_STATUS_LABELS[h.status]} · ${h.progress}%`}
                    <span className="font-normal text-slate-500"> · {h.authorName ?? 'Someone'} · {dateTimeText(h.createdAt)}</span>
                  </div>
                  {h.note && <p className="text-slate-600 whitespace-pre-wrap">{h.note}</p>}
                  {h.kind === 'HANDOVER' && <HandoverDetails details={h.details} />}
                </li>
              ))}
            </ol>
            )}</Paged>
          </div>
          {/* a contributor or reviewer who does not otherwise see the task: its daily reports are not theirs */}
          {!task.helperOnly && <TaskReportsPanel taskId={task.id} />}
          <div className="flex justify-end"><button type="button" className={ghostBtn} onClick={onClose}>Close</button></div>
        </div>
      )}
    </Dialog>
  );
};

// 20270414000400: the history line for a person added to or removed from the task, and for a blocker
const personChange = (d: Record<string, unknown> | null | undefined): string | null => {
  const p = d && typeof d.person === 'object' && d.person ? d.person as { action?: string; name?: string; role?: string } : null;
  if (!p || !p.name || !p.role || !(p.role in AI_STUDIO_TASK_PERSON_ROLE_LABELS)) return null;
  const role = AI_STUDIO_TASK_PERSON_ROLE_LABELS[p.role as keyof typeof AI_STUDIO_TASK_PERSON_ROLE_LABELS].toLowerCase();
  return p.action === 'REMOVED' ? `${p.name} is no longer the ${role}` : `${p.name} added as ${role}`;
};
// 20270414000500: the history line for a link, a subtask added, or a new parent
const taskName = (key: unknown, title: unknown) => (typeof key === 'string' && key ? key : typeof title === 'string' ? title : 'a task');
const linkChange = (d: Record<string, unknown> | null | undefined): string | null => {
  if (!d) return null;
  const l = typeof d.link === 'object' && d.link ? d.link as { action?: string; kind?: string; taskKey?: string; title?: string } : null;
  if (l && l.kind && l.kind in AI_STUDIO_LINK_LABELS) {
    const what = `${AI_STUDIO_LINK_LABELS[l.kind as keyof typeof AI_STUDIO_LINK_LABELS].OUT.toLowerCase()} ${taskName(l.taskKey, l.title)}`;
    return l.action === 'REMOVED' ? `Link removed · ${what}` : `Linked · ${what}`;
  }
  const s = typeof d.subtask === 'object' && d.subtask ? d.subtask as { taskKey?: string; title?: string } : null;
  if (s) return `Subtask added · ${taskName(s.taskKey, s.title)}`;
  const p = typeof d.parent === 'object' && d.parent ? d.parent as { to?: string | null; toTitle?: string | null } : null;
  if (p) return p.to || p.toTitle ? `Made a subtask of ${taskName(p.to, p.toTitle)}` : 'No longer a subtask';
  return null;
};
const blockerLabel = (d: Record<string, unknown> | null | undefined): string => {
  const cat = d && typeof d.category === 'string' && d.category in AI_STUDIO_BLOCKER_CATEGORY_LABELS
    ? AI_STUDIO_BLOCKER_CATEGORY_LABELS[d.category as keyof typeof AI_STUDIO_BLOCKER_CATEGORY_LABELS] : 'Blocker';
  return d && d.action === 'RESOLVED' ? `Blocker resolved · ${cat}` : `Blocked · ${cat}`;
};

const Info: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div><div className="text-xs font-semibold text-slate-500 mb-1">{label}</div><div className="text-slate-800">{children}</div></div>
);

const UpdateForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const [status, setStatus] = useState<'IN_PROGRESS' | 'ON_HOLD' | 'COMPLETED'>(task.status === 'ON_HOLD' ? 'ON_HOLD' : 'IN_PROGRESS');
  const [progress, setProgress] = useState(Math.min(task.progress, 99));
  const [note, setNote] = useState('');
  const [links, setLinks] = useState(task.attachments.join('\n'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskUpdateSchema.safeParse({ status, progress: status === 'COMPLETED' ? 100 : progress, note, attachments: linkLines(links) });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.updateTask(task.id, { status: parsed.data.status, progress: parsed.data.progress, note: parsed.data.note ?? undefined, attachments: parsed.data.attachments });
      onDone();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-200 p-4 space-y-3" aria-label="Update progress">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Status" htmlFor="ai-up-status" required>
          <select id="ai-up-status" className={fieldCls} value={status} onChange={e => setStatus(e.target.value as typeof status)}>
            <option value="IN_PROGRESS">In progress</option>
            <option value="ON_HOLD">On hold</option>
            {/* 20270414001600: a typed task is completed through its sign-off (the database refuses it here) */}
            {!task.taskType && <option value="COMPLETED">Completed</option>}
          </select>
          {task.taskType && <p className="mt-1 text-xs text-slate-500">To complete this task, use its sign-off at its last stage.</p>}
        </Field>
        <Field label={status === 'COMPLETED' ? 'Progress (100% on completion)' : `Progress: ${progress}%`} htmlFor="ai-up-progress">
          <input id="ai-up-progress" type="range" min={0} max={status === 'COMPLETED' ? 100 : 99} step={5} value={status === 'COMPLETED' ? 100 : progress} disabled={status === 'COMPLETED'}
            onChange={e => setProgress(Number(e.target.value))} className="w-full h-11" />
        </Field>
      </div>
      <Field label={status === 'COMPLETED' ? 'Completion details' : status === 'ON_HOLD' ? 'Why is it on hold?' : 'Latest update (optional)'} htmlFor="ai-up-note" required={status !== 'IN_PROGRESS'}>
        <textarea id="ai-up-note" className={textareaCls} rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
      </Field>
      <Field label="Attachment links (one per line, up to 5)" htmlFor="ai-up-links">
        <textarea id="ai-up-links" className={textareaCls} rows={2} placeholder="https://..." value={links} onChange={e => setLinks(e.target.value)} />
      </Field>
      {error && <ErrorBanner message={error} />}
      <div className="flex gap-2">
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : status === 'COMPLETED' ? 'Submit completion' : 'Save update'}</button>
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
};

const EditForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? '');
  const [priority, setPriority] = useState<string>(task.priority);
  const [dueDate, setDueDate] = useState(task.dueDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskEditSchema.safeParse({ title, description, priority, dueDate });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.editTask(task.id, { title: parsed.data.title, description: parsed.data.description ?? undefined, priority: parsed.data.priority, dueDate: parsed.data.dueDate ?? undefined });
      onDone();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-200 p-4 space-y-3" aria-label="Edit task">
      <Field label="Title" htmlFor="ai-ed-title" required><input id="ai-ed-title" className={fieldCls} value={title} maxLength={200} onChange={e => setTitle(e.target.value)} /></Field>
      <Field label="Description" htmlFor="ai-ed-desc"><textarea id="ai-ed-desc" className={textareaCls} rows={3} value={description} onChange={e => setDescription(e.target.value)} /></Field>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Priority" htmlFor="ai-ed-priority">
          <select id="ai-ed-priority" className={fieldCls} value={priority} onChange={e => setPriority(e.target.value)}>
            {AI_STUDIO_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
          </select>
        </Field>
        <Field label="Deadline" htmlFor="ai-ed-due"><input id="ai-ed-due" type="date" className={fieldCls} min={todayIso()} value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>
      </div>
      {error && <ErrorBanner message={error} />}
      <div className="flex gap-2">
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
};

/** Give a task to a person on a project. A Team Lead sees their own Team Members; the Department Head sees everybody on the project. */
export const AssignTaskDialog: React.FC<{ role: AiStudioRole; projects: AiStudioProject[]; people: AiStudioPerson[]; onClose: () => void; onDone: () => void }> = ({ role, projects, people, onClose, onDone }) => {
  const usable = projects.filter(p => p.status === 'ACTIVE' && (role !== 'LEAD' || p.mine));
  const [projectId, setProjectId] = useState(usable[0]?.id ?? '');
  // 20270221000100: the people the database offers for this project (cross-team for a Team Lead on it), with their workload; an older database
  // without it falls back to the earlier list (the project's people; a Team Lead's own Team Members)
  const offered = useLoad<AiStudioAssignees | null>(() => (projectId ? aiStudioApi.assignees(projectId).then(d => (d && Array.isArray(d.people) ? d : null), () => null) : Promise.resolve(null)), [projectId]);
  const fallback = useMemo(() => assignablePeople(people, projectId, role), [people, projectId, role]);
  const choices = useMemo<{ id: string }[]>(() => (offered.data ? offered.data.people.filter(p => p.eligible) : fallback), [offered.data, fallback]);
  const [assigneeId, setAssigneeId] = useState('');
  const chosen = offered.data?.people.find(p => p.id === assigneeId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [dueDate, setDueDate] = useState('');
  const [links, setLinks] = useState('');
  const [fields, setFields] = useState<TaskFieldsDraft>(emptyTaskFields);
  // 20270414000200: a project list with codes means the database takes the structured fields and the request key; an older one gets the earlier form
  const fieldsSupported = projects.some(p => p.code !== undefined);
  // one key for this form until it succeeds: a double click, or a retry after a lost answer, returns the task already made
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // the earlier list preselects its first person; the grouped list (several teams) waits for an explicit choice
  useEffect(() => { if (!choices.some(c => c.id === assigneeId)) setAssigneeId(offered.data ? '' : choices[0]?.id ?? ''); }, [choices, assigneeId, offered.data]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const base = { projectId, assigneeId, title, description, priority, dueDate, attachments: linkLines(links) };
    const parsed = fieldsSupported
      ? aiStudioTaskCreateFullSchema.safeParse({ ...base, ...taskFieldsPayload(fields), clientRequestId: requestId })
      : aiStudioTaskCreateSchema.safeParse(base);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const d = parsed.data;
      const created = await aiStudioApi.assignTask({ ...d, description: d.description ?? undefined, dueDate: d.dueDate ?? undefined } as AiStudioTaskForm);
      if (created?.taskKey) toast.success(`Task ${created.taskKey} assigned.`);
      if (created?.fieldsSaved === false && Object.keys(taskFieldsPayload(fields)).length) toast.warning('The task was assigned. Its type, estimate and details could not be saved yet: the database update for them has not been run.');
      notifyAiStudioChanged();
      onDone();
    } catch (err) { setError(userMessage(err)); setSaving(false); }
  };
  return (
    <Dialog title="Assign a task" description="The person is notified at once." onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Project" htmlFor="ai-as-project" required>
          <select id="ai-as-project" className={fieldCls} value={projectId} onChange={e => setProjectId(e.target.value)}>
            {usable.length === 0 && <option value="">No active project</option>}
            {usable.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        {offered.data ? (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-600">Assign to <span className="text-rose-600">*</span></div>
            <AssigneePicker data={offered.data} value={assigneeId} onChange={setAssigneeId} disabled={saving} />
            {role === 'LEAD' && !offered.data.canAssignCrossTeam ? <p className="text-xs text-slate-500">Other teams' members can be given tasks only on projects you are on.</p> : null}
            {chosen ? (
              <div className="rounded-lg border border-slate-200 p-2.5 space-y-2" data-testid="assignee-summary">
                <p className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">{chosen.fullName}</span>{chosen.designation ? ` · ${chosen.designation}` : ''} · {chosen.team}
                  {chosen.assignmentType === 'CROSS_TEAM' ? <> · <CrossTeamBadge /> <span className="block mt-1">They stay in {chosen.team}; {chosen.primaryLeadName ?? 'their Team Lead'} is told about this task.</span></> : null}
                </p>
                <WorkloadSummary person={chosen} />
              </div>
            ) : null}
          </div>
        ) : (
          <Field label={role === 'LEAD' ? 'Team Member' : 'Assign to'} htmlFor="ai-as-who" required>
            <select id="ai-as-who" className={fieldCls} value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
              {fallback.length === 0 && <option value="">{offered.loading ? 'Loading…' : 'Nobody on this project yet'}</option>}
              {fallback.map(c => <option key={c.id} value={c.id}>{c.fullName}{c.role === 'TEAM_HEAD' ? ' (Team Lead)' : ''}</option>)}
            </select>
          </Field>
        )}
        <Field label="Task title" htmlFor="ai-as-title" required><input id="ai-as-title" className={fieldCls} value={title} maxLength={200} onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="Description" htmlFor="ai-as-desc"><textarea id="ai-as-desc" className={textareaCls} rows={3} value={description} onChange={e => setDescription(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Priority" htmlFor="ai-as-priority">
            <select id="ai-as-priority" className={fieldCls} value={priority} onChange={e => setPriority(e.target.value)}>
              {AI_STUDIO_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
            </select>
          </Field>
          <Field label="Deadline" htmlFor="ai-as-due"><input id="ai-as-due" type="date" className={fieldCls} min={todayIso()} value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>
        </div>
        <Field label="Reference links (one per line, optional)" htmlFor="ai-as-links"><textarea id="ai-as-links" className={textareaCls} rows={2} placeholder="https://..." value={links} onChange={e => setLinks(e.target.value)} /></Field>
        {fieldsSupported && <TaskFieldsEditor value={fields} onChange={setFields} idPrefix="ai-as" disabled={saving} />}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving || !projectId || !assigneeId}>{saving ? 'Assigning…' : 'Assign task'}</button>
        </div>
      </form>
    </Dialog>
  );
};

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All statuses' },
  { value: 'OPEN', label: 'Not completed' },
  { value: 'OVERDUE', label: 'Overdue' },
  { value: 'ASSIGNED', label: 'Assigned' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' }   // 20270415002300: left out of the other choices
];

/**
 * A page of tasks: 'mine' (Assigned Tasks), 'ongoing' (started, not completed) or 'team' (a Team Lead's team, the Department Head's department).
 * Filtered and paged by the database. A notification can open one task straight away.
 */
export const TaskList: React.FC<{
  scope: AiStudioTasksFilter['scope']; projects: AiStudioProject[]; emptyText: string;
  /** (Phase 1b) the status filter to start with (a Home card), and a task to open at once (its address, /my-tasks/<id>) */
  initialStatus?: string; initialOpenId?: string | null; onCloseTask?: () => void;
}> = ({ scope, projects, emptyText, initialStatus = '', initialOpenId = null, onCloseTask }) => {
  const [projectId, setProjectId] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [kind, setKind] = useState<'' | 'STANDARD' | 'CROSS_TEAM'>('');
  const [page, setPage] = useState(1);
  const pendingTask = usePendingAiStudio('task');
  const [openId, setOpenIdState] = useState<string | null>(pendingTask ?? initialOpenId);
  const setOpenId = (id: string | null) => { setOpenIdState(id); if (!id) onCloseTask?.(); };
  const { data, error, loading, reload } = useLoad<AiStudioTaskPage>(
    () => aiStudioApi.tasks({ scope, projectId: projectId || undefined, status: status || undefined, kind: kind || undefined, page, pageSize: 10 }),
    [scope, projectId, status, kind, page]
  );
  useAiStudioChanged(reload);
  const team = scope === 'team';
  const anyDeletable = !!data?.items.some(t => t.canDelete);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 p-4 border-b border-slate-100">
        <select aria-label="Filter by project" className={`${fieldCls} !w-auto min-w-[10rem]`} value={projectId} onChange={e => { setProjectId(e.target.value); setPage(1); }}>
          <option value="">All projects</option>
          {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="Filter by team" className={`${fieldCls} !w-auto min-w-[10rem]`} value={kind} onChange={e => { setKind(e.target.value as typeof kind); setPage(1); }} data-testid="task-kind-filter">
          <option value="">All tasks</option>
          <option value="STANDARD">My team tasks</option>
          <option value="CROSS_TEAM">Cross-team tasks</option>
        </select>
        {scope !== 'ongoing' && (
          <select aria-label="Filter by status" className={`${fieldCls} !w-auto min-w-[10rem]`} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
            {STATUS_FILTERS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        )}
      </div>
      {error && <div className="p-4"><ErrorBanner message={error} onRetry={reload} /></div>}
      {loading && !data && <Spinner label="Loading tasks…" />}
      {data && data.items.length === 0 && !error && <p className="py-12 px-6 text-center text-sm text-slate-500">{emptyText}</p>}
      {data && data.items.length > 0 && (
        <TableWrap>
          <table className="w-full min-w-[56rem]">
            <thead className="border-b border-slate-100">
              <tr>
                <th className={thCls}>Task</th><th className={thCls}>Project</th>{team && <th className={thCls}>Assigned to</th>}
                <th className={thCls}>Assigned</th><th className={thCls}>Deadline</th><th className={thCls}>Priority</th><th className={thCls}>Status</th><th className={thCls}>Progress</th>
                {anyDeletable && <th className={thCls}><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((t: AiStudioTask) => (
                // the whole row opens the task (its full details and update history); the title stays a button for the keyboard
                <tr key={t.id} onClick={() => setOpenId(t.id)} data-testid="ai-task-row" className="hover:bg-slate-50 cursor-pointer">
                  <td className={`${tdCls} max-w-[22rem]`}>
                    {t.taskKey ? <TaskKey value={t.taskKey} className="mb-1" /> : null}
                    <button type="button" onClick={e => { e.stopPropagation(); setOpenId(t.id); }} className="block text-left font-bold text-slate-900 hover:text-blue-700">{t.title}</button>
                    {t.assignmentType === 'CROSS_TEAM' ? <CrossTeamBadge className="ml-1.5 align-middle" /> : null}
                    {t.description && <p className="text-xs text-slate-500 line-clamp-2">{t.description}</p>}
                  </td>
                  <td className={tdCls}>{t.projectName}{t.ownerTeam ? <span className="block text-xs text-slate-500">{t.ownerTeam}{t.assignedByName ? ` · by ${t.assignedByName}` : ''}</span> : null}</td>
                  {team && <td className={tdCls}>{t.assigneeId ? t.assigneeName : <span className="text-slate-500">Not assigned</span>}</td>}
                  <td className={tdCls}>{dateText(t.assignedAt)}</td>
                  <td className={tdCls}>
                    <span className={t.overdue ? 'text-rose-700 font-bold inline-flex items-center gap-1' : ''}>{t.overdue && <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />}{dateText(t.dueDate)}</span>
                  </td>
                  <td className={tdCls}><PriorityBadge priority={t.priority} /></td>
                  <td className={tdCls}><TaskStatusBadge status={t.status} />{t.taskType && t.devStage ? <StageBadge stage={t.devStage} className="mt-1 block w-fit" /> : null}{t.blocked ? <span className="mt-1 block w-fit"><BlockedBadge blocked /></span> : null}</td>
                  <td className={tdCls}><ProgressBar value={t.progress} /></td>
                  {anyDeletable && (
                    <td className={tdCls}>
                      {t.canDelete && (
                        <button type="button" data-testid="ai-task-row-delete" aria-label={`Delete task: ${t.title}`} title="Delete task"
                          onClick={e => { e.stopPropagation(); void deleteAiStudioTaskFromList(t.id).then(ok => { if (ok) reload(); }); }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {data && data.total > data.pageSize && <div className="p-4 border-t border-slate-100"><Pager page={data.page} pageSize={data.pageSize} total={data.total} noun="tasks" onPage={setPage} /></div>}
      {openId && <TaskDialog id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </Card>
  );
};

export const AssignTaskButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className={primaryBtn} onClick={onClick}><Plus className="w-4 h-4" aria-hidden="true" /> Assign task</button>
);
