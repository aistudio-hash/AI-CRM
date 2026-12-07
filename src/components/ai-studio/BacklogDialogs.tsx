import React, { useState } from 'react';
import { AI_STUDIO_PRIORITIES, type AiStudioAssignees } from '../../../shared/contracts';
import { AI_STUDIO_TASK_TYPES, AI_STUDIO_TASK_TYPE_LABELS, aiStudioBacklogAddSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { AssigneePicker } from './AssigneePicker';
import { BACKLOG_EMPTY as EMPTY, backlogBody, type BacklogDraft as Draft } from './backlogText';
import { newRequestId } from './taskFieldsDraft';
import { PRIORITY_LABELS, useLoad } from './ui';

/**
 * Phase 4d (20270414001200, D13): an item in a project's backlog that nobody has yet, and giving it to a person. The database decides who may
 * add (the Managing Director, the Department Head, a Team Lead on the project) and whom it may be given to (the rules of a new task); these
 * dialogs only collect the words. One request key per dialog: a double click or a retry adds one item.
 */
export const AddBacklogDialog: React.FC<{ projectId: string; projectName: string; onClose: () => void; onAdded: () => void }> = ({ projectId, projectName, onClose, onAdded }) => {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => ({ ...d, [k]: v }));
  const save = async () => {
    const parsed = aiStudioBacklogAddSchema.safeParse(backlogBody(draft, requestId));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the fields.'); return; }
    setSaving(true);
    setError('');
    try {
      const added = await aiStudioApi.addBacklog(projectId, parsed.data);
      toast.success(`${added.taskKey ?? added.title} is in the backlog.`);
      onAdded();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <Dialog title={`Add to the backlog · ${projectName}`} description="Nobody has it until a Team Lead gives it to someone. Nobody is told yet." onClose={onClose}>
      <form className="space-y-3" data-testid="backlog-add-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <Field label="Title" htmlFor="backlog-title" required>
          <input id="backlog-title" className={fieldCls} maxLength={200} value={draft.title} onChange={e => set('title', e.target.value)} disabled={saving} required />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Task type" htmlFor="backlog-type">
            <select id="backlog-type" className={fieldCls} value={draft.taskType} onChange={e => set('taskType', e.target.value)} disabled={saving}>
              {AI_STUDIO_TASK_TYPES.map(t => <option key={t} value={t}>{AI_STUDIO_TASK_TYPE_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Priority" htmlFor="backlog-priority">
            <select id="backlog-priority" className={fieldCls} value={draft.priority} onChange={e => set('priority', e.target.value)} disabled={saving}>
              {AI_STUDIO_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
            </select>
          </Field>
          <Field label="Estimate (hours)" htmlFor="backlog-estimate">
            <input id="backlog-estimate" type="number" min={0.5} max={999} step={0.5} className={fieldCls} value={draft.estimateHours}
              onChange={e => set('estimateHours', e.target.value)} disabled={saving} />
          </Field>
          <Field label="Deadline" htmlFor="backlog-due">
            <input id="backlog-due" type="date" className={fieldCls} value={draft.dueDate} onChange={e => set('dueDate', e.target.value)} disabled={saving} />
          </Field>
        </div>
        <Field label="Description" htmlFor="backlog-description">
          <textarea id="backlog-description" className={textareaCls} rows={3} maxLength={4000} value={draft.description} onChange={e => set('description', e.target.value)} disabled={saving} />
        </Field>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Adding…' : 'Add to the backlog'}</button>
        </div>
      </form>
    </Dialog>
  );
};

/** the item to give: a board card or the task window's task */
export type BacklogItem = { id: string; version: number | null; title: string; taskKey: string | null };

export const AssignBacklogDialog: React.FC<{ projectId: string; card: BacklogItem; onClose: () => void; onAssigned: () => void }> = ({ projectId, card, onClose, onAssigned }) => {
  const offered = useLoad<AiStudioAssignees>(() => aiStudioApi.assignees(projectId), [projectId]);
  const [assigneeId, setAssigneeId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!assigneeId) { setError('Choose who does it.'); return; }
    setSaving(true);
    setError('');
    try {
      const t = await aiStudioApi.assignBacklog(card.id, assigneeId, card.version ?? undefined);
      toast.success(`${card.taskKey ?? card.title} is given to ${t.assigneeName ?? 'them'}.`);
      onAssigned();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <Dialog title={`Give ${card.taskKey ?? card.title}`} description="It leaves the backlog as an assigned task; the person is told, as of a new task." onClose={onClose}>
      <form className="space-y-3" data-testid="backlog-assign-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        {offered.error && <ErrorBanner message={offered.error} onRetry={offered.reload} />}
        {offered.loading && !offered.data && <Spinner label="Loading the people…" />}
        {offered.data && <AssigneePicker data={offered.data} value={assigneeId} onChange={setAssigneeId} disabled={saving} />}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving || !assigneeId}>{saving ? 'Giving…' : 'Give the task'}</button>
        </div>
      </form>
    </Dialog>
  );
};
