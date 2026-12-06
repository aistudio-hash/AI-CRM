import React, { useId, useState } from 'react';
import { Link2, ListTree, Plus, X } from 'lucide-react';
import { AI_STUDIO_PRIORITIES, type AiStudioAssignees, type AiStudioLinkKind, type AiStudioTaskBrief, type AiStudioTaskDetail } from '../../../shared/contracts';
import { AI_STUDIO_LINK_KINDS, AI_STUDIO_LINK_LABELS, aiStudioSubtaskCreateSchema, aiStudioTaskLinkSchema, aiStudioTaskRefSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn } from '../tasks/head/headParts';
import { newRequestId } from './taskFieldsDraft';
import { StageBadge } from './TaskStages';
import { PRIORITY_LABELS, TaskStatusBadge, dateText, useLoad } from './ui';

/**
 * Phase 2d (20270412000600): the task this one is a subtask of, its subtasks, and the tasks it waits for, blocks, relates to or duplicates.
 * Only the tasks the caller may open are listed; the others are counted. Every button is the database's answer (canLink, canAddSubtask, canEdit),
 * and the database checks each action again, refusing a dependency that would go in a circle.
 * Nothing is shown when the database has not run the migration (the task window has no `links`).
 */

const sectionCls = 'space-y-2 rounded-lg border border-slate-200 p-3';
const headCls = 'text-xs font-semibold text-slate-500';
const smallBtn = 'inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Props = { task: AiStudioTaskDetail; onChanged: () => void; onOpenTask: (id: string) => void };

export const TaskLinks: React.FC<Props> = props => {
  if (!props.task.links) return null;
  return (
    <div className="space-y-3" data-testid="task-links">
      <ParentSection {...props} />
      <SubtasksSection {...props} />
      <LinksSection {...props} />
    </div>
  );
};

/** One linked task or subtask: opens it in the same window. */
const BriefRow: React.FC<{ brief: AiStudioTaskBrief; label?: string; onOpen: (id: string) => void; children?: React.ReactNode }> = ({ brief, label, onOpen, children }) => (
  <li className="flex flex-wrap items-center gap-2 text-sm" data-testid="task-brief">
    {label && <span className="text-xs font-semibold text-slate-500">{label}</span>}
    <button type="button" className="text-left font-semibold text-blue-700 hover:underline" onClick={() => onOpen(brief.id)}>
      {brief.taskKey ? `${brief.taskKey} · ` : ''}{brief.title}
    </button>
    <TaskStatusBadge status={brief.status} />
    {brief.devStage ? <StageBadge stage={brief.devStage} /> : null}
    <span className="text-xs text-slate-500">{brief.assigneeName ?? 'Nobody'}{brief.dueDate ? ` · due ${dateText(brief.dueDate)}` : ''}</span>
    {children}
  </li>
);

// ---- the parent
const ParentSection: React.FC<Props> = ({ task, onChanged, onOpenTask }) => {
  const [moving, setMoving] = useState(false);
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const uid = useId();
  const parent = task.parent;
  // a task with subtasks cannot become one (one level), and a completed task is not changed
  const canMove = task.canEdit && task.status !== 'COMPLETED' && !(task.subtasks?.total);
  if (!parent && !canMove) return null;
  const setParent = async (parentId: string | null) => {
    setBusy(true); setError('');
    try {
      await aiStudioApi.setTaskParent(task.id, parentId);
      toast.success(parentId ? 'The task is now a subtask.' : 'The task is no longer a subtask.');
      setMoving(false); setRef('');
      onChanged();
    } catch (err) { setError(errorMessage(err)); }
    setBusy(false);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskRefSchema.safeParse(ref);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Enter a task ID.'); return; }
    setBusy(true); setError('');
    try {
      const found = await aiStudioApi.resolveTask(parsed.data);
      if (!found) { setError('This CRM cannot look tasks up by their ID yet.'); setBusy(false); return; }
      setBusy(false);
      await setParent(found.id);
    } catch (err) { setError(errorMessage(err)); setBusy(false); }
  };
  return (
    <section className={sectionCls} aria-label="Parent task" data-testid="task-parent">
      <div className="flex items-center justify-between gap-2">
        <div className={headCls}>{parent ? 'Subtask of' : 'Parent task'}</div>
        {canMove && !moving && (
          <div className="flex gap-2">
            <button type="button" className={smallBtn} onClick={() => setMoving(true)}><ListTree className="h-3 w-3" aria-hidden="true" /> {parent ? 'Move under another task' : 'Put under a task'}</button>
            {parent && <button type="button" className={smallBtn} disabled={busy} onClick={() => void setParent(null)}>Take it out</button>}
          </div>
        )}
      </div>
      {parent && ('hidden' in parent
        ? <p className="text-sm text-slate-500">A task you cannot open.</p>
        : <ul><BriefRow brief={parent} onOpen={onOpenTask} /></ul>)}
      {moving && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate>
          <Field label="Task ID of the parent" htmlFor={`${uid}-ref`}><input id={`${uid}-ref`} className={fieldCls} value={ref} onChange={e => setRef(e.target.value)} placeholder="CRM-0142" autoFocus /></Field>
          <button type="submit" className={primaryBtn} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={ghostBtn} onClick={() => { setMoving(false); setError(''); }}>Cancel</button>
        </form>
      )}
      {error && <ErrorBanner message={error} />}
    </section>
  );
};

// ---- subtasks
const SubtasksSection: React.FC<Props> = ({ task, onChanged, onOpenTask }) => {
  const [adding, setAdding] = useState(false);
  const subs = task.subtasks;
  if (!subs || (!subs.total && !task.canAddSubtask)) return null;
  return (
    <section className={sectionCls} aria-label="Subtasks" data-testid="task-subtasks">
      <div className="flex items-center justify-between gap-2">
        <div className={headCls}>Subtasks{subs.total ? ` · ${subs.done} of ${subs.total} done` : ''}</div>
        {task.canAddSubtask && !adding && <button type="button" className={smallBtn} onClick={() => setAdding(true)}><Plus className="h-3 w-3" aria-hidden="true" /> Add a subtask</button>}
      </div>
      {subs.items.length > 0 && <ul className="space-y-1.5">{subs.items.map(s => <BriefRow key={s.id} brief={s} onOpen={onOpenTask} />)}</ul>}
      {subs.hidden > 0 && <p className="text-xs text-slate-500">{plural(subs.hidden, 'subtask is', 'subtasks are')} not yours to open.</p>}
      {!subs.total && !adding && <p className="text-sm text-slate-500">No subtasks yet.</p>}
      {adding && <SubtaskForm task={task} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); onChanged(); }} />}
    </section>
  );
};

const SubtaskForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const offered = useLoad<AiStudioAssignees>(() => aiStudioApi.assignees(task.projectId), [task.projectId]);
  const people = (offered.data?.people ?? []).filter(p => p.eligible);
  const [title, setTitle] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [priority, setPriority] = useState<string>(task.priority);
  const [dueDate, setDueDate] = useState('');
  // one key per form: a double click or a retry returns the subtask already made
  const [requestId] = useState(newRequestId);
  const uid = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { assigneeId, title, priority, dueDate, taskType: task.taskType ?? null, clientRequestId: requestId };
    const parsed = aiStudioSubtaskCreateSchema.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the subtask.'); return; }
    setSaving(true); setError('');
    try {
      const made = await aiStudioApi.createSubtask(task.id, { ...body, dueDate: dueDate || undefined, taskType: task.taskType ?? undefined });
      toast.success(made.duplicate ? 'This subtask was already added.' : `Subtask added: ${made.title}`);
      onDone();
    } catch (err) { setError(errorMessage(err)); }
    setSaving(false);
  };
  return (
    <form onSubmit={submit} className="space-y-2" noValidate data-testid="subtask-form">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Title" htmlFor={`${uid}-title`}><input id={`${uid}-title`} className={fieldCls} value={title} onChange={e => setTitle(e.target.value)} maxLength={200} autoFocus /></Field>
        <Field label="Assign to" htmlFor={`${uid}-who`}>
          <select id={`${uid}-who`} className={fieldCls} value={assigneeId} onChange={e => setAssigneeId(e.target.value)} disabled={offered.loading}>
            <option value="">{offered.loading ? 'Loading…' : people.length ? 'Choose a person' : 'Nobody can be given a task here'}</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.fullName} · {p.team}</option>)}
          </select>
        </Field>
        <Field label="Priority" htmlFor={`${uid}-priority`}>
          <select id={`${uid}-priority`} className={fieldCls} value={priority} onChange={e => setPriority(e.target.value)}>
            {AI_STUDIO_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
          </select>
        </Field>
        <Field label="Deadline (optional)" htmlFor={`${uid}-due`}><input id={`${uid}-due`} type="date" className={fieldCls} value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>
      </div>
      {offered.error && <ErrorBanner message={offered.error} onRetry={offered.reload} />}
      {error && <ErrorBanner message={error} />}
      <div className="flex gap-2">
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Adding…' : 'Add the subtask'}</button>
        <button type="button" className={ghostBtn} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
};

// ---- links
const LinksSection: React.FC<Props> = ({ task, onChanged, onOpenTask }) => {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');
  const links = task.links;
  if (!links || (!links.items.length && !links.hidden && !task.canLink)) return null;
  const unlink = async (id: string, label: string) => {
    setBusy(id);
    try { await aiStudioApi.unlinkTask(id); toast.success(`Link removed: ${label}`); onChanged(); }
    catch (err) { toast.error(errorMessage(err)); }
    setBusy('');
  };
  return (
    <section className={sectionCls} aria-label="Linked tasks" data-testid="task-linked">
      <div className="flex items-center justify-between gap-2">
        <div className={headCls}>Linked tasks</div>
        {task.canLink && !adding && <button type="button" className={smallBtn} onClick={() => setAdding(true)}><Link2 className="h-3 w-3" aria-hidden="true" /> Link a task</button>}
      </div>
      {links.waitingOpen > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800" data-testid="task-waiting">
          Waits for {plural(links.waitingOpen, 'task', 'tasks')} that {links.waitingOpen === 1 ? 'is' : 'are'} not finished yet.
        </p>
      )}
      {links.items.length > 0 && (
        <ul className="space-y-1.5">
          {links.items.map(l => {
            const label = AI_STUDIO_LINK_LABELS[l.kind][l.direction];
            return (
              <BriefRow key={l.id} brief={l.task} label={label} onOpen={onOpenTask}>
                {task.canLink && (
                  <button type="button" className="rounded-full p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-50" disabled={busy === l.id}
                    aria-label={`Remove the link: ${label} ${l.task.taskKey ?? l.task.title}`} onClick={() => void unlink(l.id, `${label} ${l.task.taskKey ?? l.task.title}`)}>
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </BriefRow>
            );
          })}
        </ul>
      )}
      {links.hidden > 0 && <p className="text-xs text-slate-500">{plural(links.hidden, 'linked task is', 'linked tasks are')} not yours to open.</p>}
      {!links.items.length && !links.hidden && !adding && <p className="text-sm text-slate-500">No linked tasks.</p>}
      {adding && <LinkForm task={task} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); onChanged(); }} />}
    </section>
  );
};

const LinkForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const [kind, setKind] = useState<AiStudioLinkKind>('DEPENDS_ON');
  const [other, setOther] = useState('');
  const uid = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskLinkSchema.safeParse({ other, kind });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the link.'); return; }
    setSaving(true); setError('');
    try {
      const made = await aiStudioApi.linkTask(task.id, parsed.data);
      toast.success(made.duplicate ? 'These tasks were already linked.' : `Linked: ${AI_STUDIO_LINK_LABELS[made.kind].OUT} ${made.task.taskKey ?? made.task.title}`);
      onDone();
    } catch (err) { setError(errorMessage(err)); }
    setSaving(false);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate data-testid="link-form">
      <Field label="This task" htmlFor={`${uid}-kind`}>
        <select id={`${uid}-kind`} className={fieldCls} value={kind} onChange={e => setKind(e.target.value as AiStudioLinkKind)}>
          {AI_STUDIO_LINK_KINDS.map(k => <option key={k} value={k}>{AI_STUDIO_LINK_LABELS[k].OUT.toLowerCase()}</option>)}
        </select>
      </Field>
      <Field label="Task ID" htmlFor={`${uid}-other`}><input id={`${uid}-other`} className={fieldCls} value={other} onChange={e => setOther(e.target.value)} placeholder="CRM-0142" autoFocus /></Field>
      <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Linking…' : 'Link'}</button>
      <button type="button" className={ghostBtn} onClick={onCancel}>Cancel</button>
      {error && <div className="w-full"><ErrorBanner message={error} /></div>}
    </form>
  );
};
