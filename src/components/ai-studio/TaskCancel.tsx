import React, { useState } from 'react';
import type { AiStudioTaskDetail } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field } from '../team-member/pipeline/shared';
import { ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { dateTimeText } from './ui';
import { newRequestId } from './taskFieldsDraft';
import { cancelReasonError, cancelledByText } from './taskCancelText';

/**
 * Phase 8a (20270415002300, D14): cancel a task that will not be done, with a reason, instead of deleting it (its history stays); restore it.
 * Offered only when the database says so (canCancel / canRestore: the person who gave it, the assignee's Team Lead, the Department Head, the
 * Managing Director); the database checks again and refuses a completed task, one with open subtasks or one in a release not deployed yet.
 */
export const CancelTaskForm: React.FC<{ task: AiStudioTaskDetail; onCancel: () => void; onDone: () => void }> = ({ task, onCancel, onDone }) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // one key per attempt: a retry after a lost answer is not a second cancellation
  const [requestId] = useState(newRequestId);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = cancelReasonError(reason);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.cancelTask(task.id, { reason: reason.trim(), expectedVersion: task.version ?? undefined, clientRequestId: requestId });
      toast.success(`Task cancelled: ${task.title}`);
      onDone();
    } catch (err) { setError(userMessage(err)); setSaving(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-rose-200 bg-rose-50/40 p-4" data-testid="cancel-task-form">
      <h3 className="text-sm font-extrabold text-slate-900">Cancel this task</h3>
      <Field label="Why is it cancelled?" htmlFor="ai-cancel-reason" required>
        <textarea id="ai-cancel-reason" className={textareaCls} rows={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} disabled={saving}
          placeholder="For example: the client dropped this feature." />
      </Field>
      <p className="text-xs text-slate-500">
        The task, its history and its daily reports are kept. It leaves the open work, the counts and the workload, and nothing on it can be
        changed until it is restored.{task.assigneeName ? ` ${task.assigneeName} is told.` : ''}
      </p>
      {error && <ErrorBanner message={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Keep the task</button>
        <button type="submit" className="inline-flex items-center rounded-lg bg-rose-600 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
          disabled={saving} data-testid="cancel-task-submit">{saving ? 'Cancelling…' : 'Cancel task'}</button>
      </div>
    </form>
  );
};

export const CancelledBanner: React.FC<{ task: AiStudioTaskDetail; onDone: () => void }> = ({ task, onDone }) => {
  const [restoring, setRestoring] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  if (!task.cancelled) return null;
  const restore = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const done = await aiStudioApi.restoreTask(task.id, { note: note.trim() || null, expectedVersion: task.version ?? undefined });
      toast.success(`Task restored: ${done.title}`);
      onDone();
    } catch (err) { setError(userMessage(err)); setSaving(false); }
  };
  return (
    <div className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3" role="status" data-testid="task-cancelled">
      <p className="text-sm font-bold text-slate-800">{cancelledByText(task.cancelled.at, task.cancelled.byName, dateTimeText)}</p>
      <p className="text-sm text-slate-700 whitespace-pre-wrap" data-testid="task-cancel-reason">{task.cancelled.reason}</p>
      <p className="text-xs text-slate-500">Nothing on a cancelled task can be changed until it is restored.</p>
      {task.canRestore && !restoring && (
        <button type="button" className={ghostBtn} onClick={() => setRestoring(true)} data-testid="task-restore">Restore the task</button>
      )}
      {task.canRestore && restoring && (
        <form onSubmit={restore} className="space-y-2" data-testid="restore-task-form">
          <Field label="Note (optional)" htmlFor="ai-restore-note">
            <textarea id="ai-restore-note" className={textareaCls} rows={2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} disabled={saving} />
          </Field>
          <p className="text-xs text-slate-500">It goes back to the stage it had when it was cancelled.</p>
          {error && <ErrorBanner message={error} />}
          <div className="flex justify-end gap-2">
            <button type="button" className={ghostBtn} onClick={() => { setRestoring(false); setError(''); }} disabled={saving}>Back</button>
            <button type="submit" className={primaryBtn} disabled={saving} data-testid="restore-task-submit">{saving ? 'Restoring…' : 'Restore'}</button>
          </div>
        </form>
      )}
    </div>
  );
};
