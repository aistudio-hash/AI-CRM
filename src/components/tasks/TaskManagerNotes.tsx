import React, { useState } from 'react';
import { CalendarClock, MessageSquare, RotateCcw, Send, ThumbsUp, TriangleAlert } from 'lucide-react';
import { localDateKey, workTasksApi, type ManagerNote, type TaskStatus } from '../../lib/workTasks';
import { taskDeadlineSchema, taskNoteSchema, taskReopenSchema } from '../../../shared/validation';
import { fmtDate, fmtDateTime } from './TaskParts';
import { NOTE_LABEL } from './taskInsights';

/** What the person who gave a task can do about it. Which of these they may use is decided by the database (`canDirect`); this only draws the choices. */
export type ManagerMode = 'COMMENT' | 'FEEDBACK' | 'CHANGES_REQUESTED' | 'REOPEN' | 'DEADLINE';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold disabled:opacity-50';
const primary = `${btn} bg-blue-600 text-white hover:bg-blue-700`;
const outline = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
const amber = `${btn} border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100`;
const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';

const TONE: Record<ManagerNote['kind'], string> = {
  COMMENT: 'bg-slate-100 text-slate-700', FEEDBACK: 'bg-emerald-50 text-emerald-700', CHANGES_REQUESTED: 'bg-amber-50 text-amber-800',
  REOPENED: 'bg-violet-50 text-violet-700', DEADLINE_CHANGED: 'bg-blue-50 text-blue-700'
};

/** The action buttons, in the task's bottom bar. A completed task is reopened; an open one gets changes requested and a new deadline. */
export const ManagerButtons: React.FC<{ status: TaskStatus; onPick: (m: ManagerMode) => void }> = ({ status, onPick }) => (
  <>
    <button type="button" className={outline} onClick={() => onPick('COMMENT')} data-testid="mgr-comment"><MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> Add comment</button>
    <button type="button" className={outline} onClick={() => onPick('FEEDBACK')} data-testid="mgr-feedback"><ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" /> Send feedback</button>
    {status !== 'COMPLETED' && <button type="button" className={amber} onClick={() => onPick('CHANGES_REQUESTED')} data-testid="mgr-changes"><TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" /> Request changes</button>}
    {status === 'COMPLETED' && <button type="button" className={amber} onClick={() => onPick('REOPEN')} data-testid="mgr-reopen"><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reopen task</button>}
    {status !== 'COMPLETED' && <button type="button" className={outline} onClick={() => onPick('DEADLINE')} data-testid="mgr-deadline"><CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> Change deadline</button>}
  </>
);

const COPY: Record<ManagerMode, { title: string; label: string; hint: string; submit: string }> = {
  COMMENT: { title: 'Add a comment', label: 'Comment', hint: 'The employee is notified. It is kept with the task and cannot be edited.', submit: 'Post comment' },
  FEEDBACK: { title: 'Send feedback', label: 'Feedback', hint: 'Tell the employee how the work is going. They are notified.', submit: 'Send feedback' },
  CHANGES_REQUESTED: { title: 'Request changes', label: 'What needs to change', hint: 'The task stays open and the employee is notified straight away.', submit: 'Request changes' },
  REOPEN: { title: 'Reopen this task', label: 'What needs to be done again', hint: 'It goes back to In progress at the progress last reported before completion. All earlier updates stay.', submit: 'Reopen task' },
  DEADLINE: { title: 'Change the deadline', label: 'Reason (optional)', hint: 'The employee is notified of the new date.', submit: 'Save deadline' }
};

const ComposeForm: React.FC<{ taskId: string; mode: ManagerMode; dueDate: string | null; onDone: (message: string) => void; onCancel: () => void }> = ({ taskId, mode, dueDate, onDone, onCancel }) => {
  const [text, setText] = useState('');
  const [date, setDate] = useState(dueDate && dueDate >= localDateKey() ? dueDate : localDateKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = COPY[mode];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    // the same rules the server applies (shared/validation.ts); the database checks again and decides who may do this
    const check = mode === 'REOPEN' ? taskReopenSchema.safeParse({ reason: text })
      : mode === 'DEADLINE' ? taskDeadlineSchema.safeParse({ dueDate: date, reason: text || undefined })
        : taskNoteSchema.safeParse({ kind: mode, body: text });
    if (!check.success) { setError(check.error.issues[0]?.message ?? 'Check what you entered.'); return; }
    setBusy(true);
    try {
      if (mode === 'REOPEN') { await workTasksApi.reopen(taskId, text); onDone('Task reopened. It is In progress again and the employee has been told.'); }
      else if (mode === 'DEADLINE') { await workTasksApi.setDeadline(taskId, date, text); onDone('Deadline changed. The employee has been told.'); }
      else { await workTasksApi.addNote(taskId, mode, text); onDone(mode === 'CHANGES_REQUESTED' ? 'Changes requested. The employee has been told.' : mode === 'FEEDBACK' ? 'Feedback sent.' : 'Comment added.'); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mb-4 space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/30 p-3.5" aria-label={copy.title} data-testid="mgr-form">
      <div className="text-[13px] font-bold text-slate-900">{copy.title}</div>
      <p className="text-[11px] text-slate-500">{copy.hint}</p>
      {mode === 'DEADLINE' && (
        <label className="block text-xs font-semibold text-slate-700">New deadline
          <input type="date" className={`${field} mt-1 max-w-[220px]`} value={date} min={localDateKey()} onChange={e => setDate(e.target.value)} required data-testid="mgr-date" />
          <span className="mt-0.5 block text-[11px] font-normal text-slate-500">Now: {dueDate ? fmtDate(dueDate) : 'no deadline'}</span>
        </label>
      )}
      <label className="block text-xs font-semibold text-slate-700">{copy.label}
        <textarea className={`${field} mt-1`} rows={3} maxLength={2000} value={text} onChange={e => setText(e.target.value)} data-testid="mgr-text" />
      </label>
      {error && <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={busy} data-testid="mgr-submit"><Send className="h-3.5 w-3.5" aria-hidden="true" /> {busy ? 'Saving…' : copy.submit}</button>
        <button type="button" className={outline} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
};

/** "Feedback and comments": the compose form (when an action was chosen) and everything the giver has said or done on the task, newest first. */
export const ManagerNotes: React.FC<{ taskId: string; dueDate: string | null; notes: ManagerNote[]; mode: ManagerMode | null; onDone: (message: string) => void; onCancel: () => void }> = ({ taskId, dueDate, notes, mode, onDone, onCancel }) => (
  <>
    {mode && <ComposeForm key={mode} taskId={taskId} mode={mode} dueDate={dueDate} onDone={onDone} onCancel={onCancel} />}
    {notes.length === 0 ? <p className="text-xs text-slate-500">No comment or feedback yet.</p> : (
      <ul className="space-y-2.5" aria-label="Feedback and comments">
        {notes.map(n => (
          <li key={n.id} className="rounded-xl border border-slate-200 bg-white p-3" data-testid="manager-note">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${TONE[n.kind]}`}>{NOTE_LABEL[n.kind]}</span>
              <span className="font-semibold text-slate-900">{n.authorName ?? 'Unknown'}</span>
              <span className="text-[11px] text-slate-400">{fmtDateTime(n.at)}</span>
            </div>
            {n.kind === 'DEADLINE_CHANGED' && typeof n.data?.to === 'string' && (
              <p className="mt-1 text-[12px] text-slate-700">{n.data.from ? `${fmtDate(String(n.data.from))} → ` : ''}<strong>{fmtDate(n.data.to)}</strong></p>
            )}
            <p className="mt-1 whitespace-pre-line break-words text-[13px] text-slate-800">{n.body}</p>
          </li>
        ))}
      </ul>
    )}
  </>
);
