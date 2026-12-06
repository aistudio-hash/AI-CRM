import React, { useEffect, useId, useState } from 'react';
import { Link2, Plus, X } from 'lucide-react';
import { AI_STUDIO_PRIORITIES, type AiStudioAssignees, type AiStudioProject, type DevBug } from '../../../shared/contracts';
import { AI_STUDIO_DEV_STAGE_LABELS, AI_STUDIO_TASK_TYPE_LABELS, AI_STUDIO_TASK_TYPES, bugTaskCreateSchema, bugTaskLinkSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { bugsApi } from '../../lib/api/bugs';
import { errorMessage } from '../../lib/api/client';
import { bugWhen } from './bugUi';
import { ticketTaskDraft } from './ticketTaskDraft';

/**
 * Phase 3b (20270412000800): the AI Studio tasks that do a ticket's work. Developers link a task they may open, or create one from the ticket
 * (only those who may give AI Studio tasks: `canCreateTask`; ai_studio_task_create checks it again). A task they may not open shows its ID and
 * stage only. Nothing is shown before the migration (the ticket has no `tasks`).
 */

const inputCls = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const btnPrimary = `${btn} bg-indigo-600 text-white hover:bg-indigo-700`;
const btnGhost = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
const PRIORITY_LABEL: Record<string, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };
const newRequestId = () => `bt-${(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`;

type Run = (fn: () => Promise<DevBug>, done: string) => Promise<boolean>;

export const TicketTasks: React.FC<{ b: DevBug; busy: boolean; run: Run }> = ({ b, busy, run }) => {
  const [mode, setMode] = useState<'' | 'link' | 'create'>('');
  if (!b.tasks) return null;
  const done = b.tasks.filter(t => t.status === 'COMPLETED').length;
  return (
    <section className="space-y-2 rounded-xl border border-slate-200 p-3" data-testid="ticket-tasks">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase text-slate-500">Linked work{b.tasks.length ? ` · ${done} of ${b.tasks.length} done` : ''}</h3>
        {b.canLinkTask && !mode && (
          <div className="flex gap-2">
            <button type="button" className={btnGhost} onClick={() => setMode('link')}><Link2 className="w-4 h-4" aria-hidden /> Link a task</button>
            {b.canCreateTask && <button type="button" className={btnGhost} onClick={() => setMode('create')}><Plus className="w-4 h-4" aria-hidden /> Create a task</button>}
          </div>
        )}
      </div>
      {b.tasks.length === 0 ? <p className="text-xs text-slate-500">No task does this ticket&apos;s work yet.</p> : (
        <ul className="space-y-1.5">
          {b.tasks.map(t => (
            <li key={t.taskId} className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm" data-testid="ticket-task">
              <div className="min-w-0">
                <span className="font-mono font-semibold text-slate-800">{t.taskKey ?? 'Task'}</span>
                {t.title ? <span className="text-slate-700"> · {t.title}</span> : <span className="text-slate-500"> · a task you cannot open</span>}
                <div className="text-xs text-slate-500">
                  {t.devStage ? AI_STUDIO_DEV_STAGE_LABELS[t.devStage] : t.status} · {t.progress}%{t.assigneeName ? ` · ${t.assigneeName}` : ''}{t.projectName ? ` · ${t.projectName}` : ''}
                  {` · linked by ${t.linkedByName ?? 'someone'} ${bugWhen(t.linkedAt)}`}
                </div>
                {t.note ? <div className="text-xs text-slate-600">{t.note}</div> : null}
              </div>
              {t.canUnlink && (
                <button type="button" className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-200 disabled:opacity-50" disabled={busy}
                  aria-label={`Unlink ${t.taskKey ?? 'the task'}`} onClick={() => void run(() => bugsApi.unlinkTask(b.id, t.taskId), `Unlinked ${t.taskKey ?? 'the task'}.`)}>
                  <X className="w-4 h-4" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {mode === 'link' && <LinkTaskForm b={b} busy={busy} run={run} onClose={() => setMode('')} />}
      {mode === 'create' && <CreateTaskForm b={b} busy={busy} run={run} onClose={() => setMode('')} />}
    </section>
  );
};

const LinkTaskForm: React.FC<{ b: DevBug; busy: boolean; run: Run; onClose: () => void }> = ({ b, busy, run, onClose }) => {
  const uid = useId();
  const [task, setTask] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const save = () => {
    const parsed = bugTaskLinkSchema.safeParse({ task, note });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the task ID.'); return; }
    setError('');
    void run(() => bugsApi.linkTask(b.id, parsed.data), `Linked ${parsed.data.task.toUpperCase()}.`).then(ok => { if (ok) onClose(); });
  };
  return (
    <div className="space-y-2" data-testid="ticket-task-link">
      <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-task`}>Task ID</label>
      <input id={`${uid}-task`} className={inputCls} value={task} onChange={e => setTask(e.target.value)} placeholder="CRM-0142" autoFocus />
      <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-note`}>Note (optional)</label>
      <input id={`${uid}-note`} className={inputCls} value={note} maxLength={500} onChange={e => setNote(e.target.value)} />
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className={btnPrimary} disabled={busy} onClick={save}>Link the task</button>
        <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
};

const CreateTaskForm: React.FC<{ b: DevBug; busy: boolean; run: Run; onClose: () => void }> = ({ b, busy, run, onClose }) => {
  const uid = useId();
  const draft = ticketTaskDraft(b);
  const [projects, setProjects] = useState<AiStudioProject[] | null>(null);
  const [projectId, setProjectId] = useState(draft.projectId);
  const [offered, setOffered] = useState<AiStudioAssignees | null>(null);
  const [assigneeId, setAssigneeId] = useState('');
  const [title, setTitle] = useState(draft.title);
  const [description, setDescription] = useState(draft.description);
  const [priority, setPriority] = useState(draft.priority);
  const [taskType, setTaskType] = useState<string>(draft.taskType ?? '');
  const [dueDate, setDueDate] = useState('');
  // one key per form: a double click or a retry links the task already made
  const [requestId] = useState(newRequestId);
  const [error, setError] = useState('');
  useEffect(() => {
    aiStudioApi.projects().then(ps => {
      const open = ps.filter(p => p.status !== 'ARCHIVED' && p.status !== 'COMPLETED');
      setProjects(open);
      setProjectId(id => (open.some(p => p.id === id) ? id : ''));
    }, e => { setProjects([]); setError(errorMessage(e)); });
  }, []);
  useEffect(() => {
    setOffered(null); setAssigneeId('');
    if (projectId) aiStudioApi.assignees(projectId).then(setOffered, e => setError(errorMessage(e)));
  }, [projectId]);
  const people = (offered?.people ?? []).filter(p => p.eligible);
  const save = () => {
    const tech = { existingBehaviour: draft.existingBehaviour || null, expectedBehaviour: draft.expectedBehaviour || null };
    const parsed = bugTaskCreateSchema.safeParse({ projectId, assigneeId, title, description, priority, dueDate, taskType, clientRequestId: requestId,
      ...(tech.existingBehaviour || tech.expectedBehaviour ? { tech } : {}) });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the task.'); return; }
    setError('');
    void run(() => bugsApi.createTask(b.id, parsed.data), 'Task created and linked.').then(ok => { if (ok) onClose(); });
  };
  return (
    <div className="space-y-2" data-testid="ticket-task-create">
      <p className="text-xs text-slate-500">The task starts from the ticket. Change what the developer needs; the reporter&apos;s name and files stay on the ticket.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-proj`}>Project</label>
          <select id={`${uid}-proj`} className={inputCls} value={projectId} disabled={projects === null} onChange={e => setProjectId(e.target.value)}>
            <option value="">{projects === null ? 'Loading…' : 'Choose a project'}</option>
            {(projects ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-who`}>Assign to</label>
          <select id={`${uid}-who`} className={inputCls} value={assigneeId} disabled={!projectId || !offered} onChange={e => setAssigneeId(e.target.value)}>
            <option value="">{!projectId ? 'Choose the project first' : !offered ? 'Loading…' : people.length ? 'Choose a person' : 'Nobody can be given a task here'}</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.fullName} · {p.team}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-title`}>Title</label>
          <input id={`${uid}-title`} className={inputCls} value={title} maxLength={200} onChange={e => setTitle(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-desc`}>Description</label>
          <textarea id={`${uid}-desc`} rows={4} className={inputCls} value={description} maxLength={4000} onChange={e => setDescription(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-type`}>Type</label>
          <select id={`${uid}-type`} className={inputCls} value={taskType} onChange={e => setTaskType(e.target.value)}>
            <option value="">Not set</option>
            {AI_STUDIO_TASK_TYPES.map(t => <option key={t} value={t}>{AI_STUDIO_TASK_TYPE_LABELS[t]}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-pri`}>Priority</label>
          <select id={`${uid}-pri`} className={inputCls} value={priority} onChange={e => setPriority(e.target.value)}>
            {AI_STUDIO_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-due`}>Deadline (optional)</label>
          <input id={`${uid}-due`} type="date" className={inputCls} value={dueDate} onChange={e => setDueDate(e.target.value)} />
        </div>
      </div>
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className={btnPrimary} disabled={busy} onClick={save} data-testid="ticket-task-create-save">Create and link</button>
        <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
};

/** What the reporter reads about the work (never a task's details). */
export const ticketWorkText = (w: DevBug['work']): string | null =>
  w === 'SCHEDULED' ? 'Work scheduled: the Developer Team has planned the work on it.'
  : w === 'DONE' ? 'The fix is done. The Developer Team will confirm and resolve it.'
  : null;
