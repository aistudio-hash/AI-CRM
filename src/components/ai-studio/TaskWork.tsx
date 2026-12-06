import React, { useState } from 'react';
import { AlertOctagon, Check, Plus, Trash2, X } from 'lucide-react';
import type { AiStudioAssignees, AiStudioBlocker, AiStudioTaskDetail, AiStudioTaskPersonRole } from '../../../shared/contracts';
import {
  AI_STUDIO_BLOCKER_CATEGORIES, AI_STUDIO_BLOCKER_CATEGORY_LABELS, AI_STUDIO_TASK_PERSON_ROLES, AI_STUDIO_TASK_PERSON_ROLE_LABELS,
  aiStudioBlockerRaiseSchema, aiStudioChecklistAddSchema, aiStudioTaskNoteSchema, aiStudioTaskPersonSchema
} from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { newRequestId } from './taskFieldsDraft';
import { dateTimeText, useLoad } from './ui';

/**
 * Phase 2c (20270411000500): the people on a task (contributors, a code reviewer, a QA reviewer), its checklist, its blockers and notes from the
 * people working on it. Every button is the database's answer (canManagePeople, canKeepChecklist, canWorkOn), and every action is checked there again.
 * Nothing is shown when the database has not run the migration (the task window has no `people`).
 */

const sectionCls = 'space-y-2 rounded-lg border border-slate-200 p-3';
const headCls = 'text-xs font-semibold text-slate-500';
const smallBtn = 'inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

/** "Blocked" next to a task in a list or a window. */
export const BlockedBadge: React.FC<{ blocked?: boolean }> = ({ blocked }) =>
  blocked ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700" data-testid="task-blocked">
      <AlertOctagon className="h-3 w-3" aria-hidden="true" /> Blocked
    </span>
  ) : null;

/** The sections of the task window added in Phase 2c (people, checklist, blockers, a note). */
export const TaskWork: React.FC<{ task: AiStudioTaskDetail; onChanged: () => void }> = ({ task, onChanged }) => {
  if (!task.people) return null;
  return (
    <div className="space-y-3" data-testid="task-work">
      <PeopleSection task={task} onChanged={onChanged} />
      <ChecklistSection task={task} onChanged={onChanged} />
      <BlockersSection task={task} onChanged={onChanged} />
      {task.canWorkOn && <NoteForm task={task} onChanged={onChanged} />}
    </div>
  );
};

// ---- people
const PeopleSection: React.FC<{ task: AiStudioTaskDetail; onChanged: () => void }> = ({ task, onChanged }) => {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');
  const people = task.people ?? [];
  if (!people.length && !task.canManagePeople) return null;
  const remove = async (profileId: string, role: AiStudioTaskPersonRole, name: string) => {
    setBusy(`${profileId}:${role}`);
    try {
      await aiStudioApi.removeTaskPerson(task.id, { profileId, role });
      toast.success(`${name} is no longer the task's ${AI_STUDIO_TASK_PERSON_ROLE_LABELS[role].toLowerCase()}.`);
      onChanged();
    } catch (err) { toast.error(errorMessage(err)); }
    setBusy('');
  };
  return (
    <section className={sectionCls} aria-label="People on the task" data-testid="task-people">
      <div className="flex items-center justify-between gap-2">
        <div className={headCls}>People on the task</div>
        {task.canManagePeople && !adding && <button type="button" className={smallBtn} onClick={() => setAdding(true)}><Plus className="h-3 w-3" aria-hidden="true" /> Add a person</button>}
      </div>
      {people.length ? (
        <ul className="flex flex-wrap gap-2">
          {people.map(p => (
            <li key={`${p.profileId}:${p.role}`} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700">
              <span className="font-semibold">{p.name}</span><span className="text-slate-500">· {AI_STUDIO_TASK_PERSON_ROLE_LABELS[p.role]}</span>
              {task.canManagePeople && (
                <button type="button" className="rounded-full p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-50" aria-label={`Remove ${p.name} as ${AI_STUDIO_TASK_PERSON_ROLE_LABELS[p.role]}`}
                  disabled={busy === `${p.profileId}:${p.role}`} onClick={() => void remove(p.profileId, p.role, p.name)}>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-slate-500">Only the assignee works on this task.</p>}
      {adding && <AddPersonForm task={task} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); onChanged(); }} />}
    </section>
  );
};

const AddPersonForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  // the people the database offers for this project under the rules of giving a task; it checks them again
  const offered = useLoad<AiStudioAssignees>(() => aiStudioApi.assignees(task.projectId), [task.projectId]);
  const people = (offered.data?.people ?? []).filter(p => p.eligible && p.id !== task.assigneeId);
  const [profileId, setProfileId] = useState('');
  const [role, setRole] = useState<AiStudioTaskPersonRole>('CONTRIBUTOR');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskPersonSchema.safeParse({ profileId, role });
    if (!parsed.success) { setError('Choose a person and their role.'); return; }
    setSaving(true);
    setError('');
    try {
      const r = await aiStudioApi.addTaskPerson(task.id, parsed.data);
      if (r.added) toast.success(`${r.name} added as ${AI_STUDIO_TASK_PERSON_ROLE_LABELS[parsed.data.role].toLowerCase()}.`);
      onDone();
    } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-2 rounded-md bg-slate-50 p-2" data-testid="task-people-form">
      {offered.error && <ErrorBanner message={offered.error} onRetry={offered.reload} />}
      {offered.loading && !offered.data ? <Spinner label="Loading people…" /> : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Field label="Person" htmlFor="ai-tp-who" required>
            <select id="ai-tp-who" className={fieldCls} value={profileId} onChange={e => setProfileId(e.target.value)} disabled={saving}>
              <option value="">{people.length ? 'Choose a person' : 'Nobody else can be added'}</option>
              {people.map(p => <option key={p.id} value={p.id}>{p.fullName} · {p.team}</option>)}
            </select>
          </Field>
          <Field label="Role" htmlFor="ai-tp-role" required>
            <select id="ai-tp-role" className={fieldCls} value={role} onChange={e => setRole(e.target.value as AiStudioTaskPersonRole)} disabled={saving}>
              {AI_STUDIO_TASK_PERSON_ROLES.map(r => <option key={r} value={r}>{AI_STUDIO_TASK_PERSON_ROLE_LABELS[r]}</option>)}
            </select>
          </Field>
        </div>
      )}
      <p className="text-xs text-slate-500">Nobody reviews or tests their own task; the QA reviewer is not a contributor. The person is told.</p>
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving || !profileId}>{saving ? 'Adding…' : 'Add'}</button>
      </div>
    </form>
  );
};

// ---- checklist
const ChecklistSection: React.FC<{ task: AiStudioTaskDetail; onChanged: () => void }> = ({ task, onChanged }) => {
  const items = task.checklist ?? [];
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  if (!items.length && !task.canKeepChecklist) return null;
  const done = items.filter(i => i.done).length;
  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError('');
    try { await action(); onChanged(); } catch (err) { setError(errorMessage(err)); }
    setBusy('');
  };
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioChecklistAddSchema.safeParse({ text });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Write the step.'); return; }
    void run('add', async () => { await aiStudioApi.addChecklistItem(task.id, parsed.data.text); setText(''); });
  };
  return (
    <section className={sectionCls} aria-label="Checklist" data-testid="task-checklist">
      <div className={headCls}>Checklist{items.length ? ` · ${done} of ${items.length} done` : ''}</div>
      {items.length > 0 && (
        <ul className="space-y-1">
          {items.map(i => (
            <li key={i.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4" id={`ai-cl-${i.id}`} checked={i.done} disabled={!task.canWorkOn || busy === i.id}
                onChange={e => void run(i.id, () => aiStudioApi.setChecklistItem(i.id, e.target.checked))} />
              <label htmlFor={`ai-cl-${i.id}`} className={`flex-1 ${i.done ? 'text-slate-500 line-through' : 'text-slate-800'}`}>
                {i.text}{i.done && i.doneByName ? <span className="ml-1 text-xs text-slate-400 no-underline">· {i.doneByName}</span> : null}
              </label>
              {task.canKeepChecklist && (
                <button type="button" className="rounded p-0.5 text-slate-400 hover:text-rose-600 disabled:opacity-50" aria-label={`Remove the step "${i.text}"`}
                  disabled={busy === `rm:${i.id}`} onClick={() => void run(`rm:${i.id}`, () => aiStudioApi.removeChecklistItem(i.id))}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {task.canKeepChecklist && (
        <form onSubmit={add} className="flex gap-2">
          <label htmlFor="ai-cl-new" className="sr-only">New step</label>
          <input id="ai-cl-new" className={fieldCls} maxLength={300} placeholder="Add a step" value={text} onChange={e => setText(e.target.value)} disabled={busy === 'add'} />
          <button type="submit" className={ghostBtn} disabled={busy === 'add' || !text.trim()}>Add</button>
        </form>
      )}
      {error && <ErrorBanner message={error} />}
    </section>
  );
};

// ---- blockers
const BlockersSection: React.FC<{ task: AiStudioTaskDetail; onChanged: () => void }> = ({ task, onChanged }) => {
  const blockers = task.blockers ?? [];
  const [raising, setRaising] = useState(false);
  if (!blockers.length && !task.canWorkOn) return null;
  const open = blockers.filter(b => !b.resolvedAt);
  const closed = blockers.filter(b => b.resolvedAt);
  return (
    <section className={sectionCls} aria-label="Blockers" data-testid="task-blockers">
      <div className="flex items-center justify-between gap-2">
        <div className={`${headCls} flex items-center gap-2`}>Blockers <BlockedBadge blocked={open.length > 0} /></div>
        {task.canWorkOn && !raising && <button type="button" className={smallBtn} onClick={() => setRaising(true)}><AlertOctagon className="h-3 w-3" aria-hidden="true" /> Raise a blocker</button>}
      </div>
      {open.map(b => <BlockerRow key={b.id} task={task} blocker={b} onChanged={onChanged} />)}
      {!open.length && !raising && <p className="text-xs text-slate-500">Nothing blocks this task.</p>}
      {raising && <BlockerForm task={task} onCancel={() => setRaising(false)} onDone={() => { setRaising(false); onChanged(); }} />}
      {closed.length > 0 && (
        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer">{closed.length} resolved</summary>
          <ul className="mt-1 space-y-1">
            {closed.map(b => (
              <li key={b.id}>
                <span className="font-semibold">{AI_STUDIO_BLOCKER_CATEGORY_LABELS[b.category]}</span>: {b.description}
                {' '}· resolved {dateTimeText(b.resolvedAt)}{b.resolvedByName ? ` by ${b.resolvedByName}` : ''}{b.resolution ? ` · ${b.resolution}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
};

const BlockerRow: React.FC<{ task: AiStudioTaskDetail; blocker: AiStudioBlocker; onChanged: () => void }> = ({ task, blocker: b, onChanged }) => {
  const [resolving, setResolving] = useState(false);
  const [resolution, setResolution] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const resolve = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.resolveBlocker(b.id, resolution.trim() || null);
      toast.success('Blocker resolved.');
      onChanged();
    } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  return (
    <div className="rounded-md border border-rose-200 bg-rose-50/50 p-2 text-sm" data-testid="task-blocker">
      <div className="font-semibold text-rose-800">{AI_STUDIO_BLOCKER_CATEGORY_LABELS[b.category]}</div>
      <p className="text-slate-700 whitespace-pre-wrap">{b.description}</p>
      <div className="text-xs text-slate-500">
        Raised by {b.raisedByName ?? 'someone'} · {dateTimeText(b.raisedAt)}
        {b.needsFromName ? ` · waits for ${b.needsFromName}` : ''}{b.needsTeam ? ` · needs ${b.needsTeam}` : ''}
      </div>
      {b.expectedNextAction && <div className="text-xs text-slate-600">Next: {b.expectedNextAction}</div>}
      {!resolving ? (
        // the database decides who may resolve it; it answers FORBIDDEN otherwise
        task.canWorkOn || task.canEdit ? <button type="button" className={`${smallBtn} mt-1`} onClick={() => setResolving(true)}><Check className="h-3 w-3" aria-hidden="true" /> Resolve</button> : null
      ) : (
        <form onSubmit={resolve} className="mt-2 space-y-2">
          <Field label="How it was resolved (optional)" htmlFor={`ai-bl-res-${b.id}`}>
            <textarea id={`ai-bl-res-${b.id}`} className={textareaCls} rows={2} maxLength={1000} value={resolution} onChange={e => setResolution(e.target.value)} disabled={saving} />
          </Field>
          {error && <ErrorBanner message={error} />}
          <div className="flex justify-end gap-2">
            <button type="button" className={ghostBtn} onClick={() => setResolving(false)} disabled={saving}>Cancel</button>
            <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Resolve'}</button>
          </div>
        </form>
      )}
    </div>
  );
};

const BlockerForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [needsTeam, setNeedsTeam] = useState('');
  const [next, setNext] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioBlockerRaiseSchema.safeParse({ category, description, needsTeam, expectedNextAction: next });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const b = await aiStudioApi.raiseBlocker(task.id, parsed.data);
      toast.success(b.duplicate ? 'This blocker is already open.' : 'Blocker raised. The assignee and the Team Lead are told.');
      onDone();
    } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-2 rounded-md bg-slate-50 p-2" data-testid="task-blocker-form">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Field label="Kind" htmlFor="ai-bl-cat" required>
          <select id="ai-bl-cat" className={fieldCls} value={category} onChange={e => setCategory(e.target.value)} disabled={saving}>
            <option value="">Choose</option>
            {AI_STUDIO_BLOCKER_CATEGORIES.map(c => <option key={c} value={c}>{AI_STUDIO_BLOCKER_CATEGORY_LABELS[c]}</option>)}
          </select>
        </Field>
        <Field label="Needs (team or outside party, optional)" htmlFor="ai-bl-team">
          <input id="ai-bl-team" className={fieldCls} maxLength={100} value={needsTeam} onChange={e => setNeedsTeam(e.target.value)} disabled={saving} />
        </Field>
      </div>
      <Field label="What blocks the task" htmlFor="ai-bl-desc" required>
        <textarea id="ai-bl-desc" className={textareaCls} rows={2} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} disabled={saving} />
      </Field>
      <Field label="Next action (optional)" htmlFor="ai-bl-next">
        <input id="ai-bl-next" className={fieldCls} maxLength={500} value={next} onChange={e => setNext(e.target.value)} disabled={saving} />
      </Field>
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Raising…' : 'Raise blocker'}</button>
      </div>
    </form>
  );
};

// ---- a note
const NoteForm: React.FC<{ task: AiStudioTaskDetail; onChanged: () => void }> = ({ task, onChanged }) => {
  const [note, setNote] = useState('');
  // one key per note: a double click or a retry after a lost answer adds it once
  const [requestId, setRequestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioTaskNoteSchema.safeParse({ note, clientRequestId: requestId });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Write the note.'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.addTaskNote(task.id, parsed.data);
      setNote('');
      setRequestId(newRequestId());
      onChanged();
    } catch (err) { setError(errorMessage(err)); }
    setSaving(false);
  };
  return (
    <form onSubmit={submit} className={sectionCls} data-testid="task-note-form">
      <Field label="Add a note to the history" htmlFor="ai-tn-note">
        <textarea id="ai-tn-note" className={textareaCls} rows={2} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} disabled={saving}
          placeholder={task.canUpdate ? 'A note without changing the progress' : 'What you did or found'} />
      </Field>
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end"><button type="submit" className={ghostBtn} disabled={saving || note.trim().length < 3}>{saving ? 'Adding…' : 'Add note'}</button></div>
    </form>
  );
};
