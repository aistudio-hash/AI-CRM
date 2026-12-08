import React, { useState } from 'react';
import { CalendarClock, MessageSquare, RotateCcw, Send } from 'lucide-react';
import type { TaskActivityEntry, TaskManagement, TaskNoteKind } from '../../../shared/contracts';
import { taskDueDateSchema, taskNoteSchema, taskReopenSchema } from '../../../shared/validation';
import { workTasksApi } from '../../lib/workTasks';
import { fmtDate, fmtDateTime } from './TaskParts';
import { Avatar } from './PeoplePicker';

const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold disabled:opacity-50';
const primary = `${btn} bg-blue-600 text-white hover:bg-blue-700`;
const outline = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
const caution = `${btn} border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100`;

const KIND_LABEL: Record<TaskNoteKind, string> = { COMMENT: 'Comment', FEEDBACK: 'Feedback', CHANGES_REQUESTED: 'Request changes' };
const KIND_TONE: Record<TaskActivityEntry['kind'], string> = {
  COMMENT: 'bg-slate-100 text-slate-700', FEEDBACK: 'bg-blue-50 text-blue-700', CHANGES_REQUESTED: 'bg-amber-50 text-amber-800',
  REOPENED: 'bg-rose-50 text-rose-700', DUE_DATE_CHANGED: 'bg-violet-50 text-violet-700'
};
/** How an entry reads in the history (what happened), as opposed to the button that made it. */
export const ACTIVITY_LABEL: Record<TaskActivityEntry['kind'], string> = { COMMENT: 'Comment', FEEDBACK: 'Feedback', CHANGES_REQUESTED: 'Changes requested', REOPENED: 'Task reopened', DUE_DATE_CHANGED: 'Due date changed' };

/** What the manager wrote, newest last. Visible to the employee too: it is addressed to them. */
export const NoteList: React.FC<{ entries: TaskActivityEntry[] }> = ({ entries }) => (
  <ol className="space-y-2.5" aria-label="Comments and feedback">
    {entries.map(e => (
      <li key={e.id} className="rounded-xl border border-slate-200 bg-white p-3.5" data-testid="activity-note">
        <div className="flex flex-wrap items-center gap-2">
          <Avatar name={e.actorName ?? '?'} id={e.actorId ?? undefined} size="sm" />
          <span className="text-[13px] font-semibold text-slate-900">{e.actorName ?? 'Unknown'}</span>
          <span className="text-[11px] text-slate-400">{fmtDateTime(e.at)}</span>
          <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${KIND_TONE[e.kind]}`}>{ACTIVITY_LABEL[e.kind]}</span>
        </div>
        {e.note && <p className="mt-2 whitespace-pre-line break-words text-[13px] text-slate-800">{e.note}</p>}
      </li>
    ))}
  </ol>
);

type Open = null | 'NOTE' | 'REOPEN' | 'DUE';

/**
 * The actions of the person who delegated the task (or someone above them): comment, feedback, request changes, reopen, a new due date, and the
 * complete work history. The buttons are exactly what the database said this person may do; the database checks again when each one is used.
 */
export const TaskManagePanel: React.FC<{
  taskId: string; mgmt: TaskManagement; status: string; progress: number; dueDate: string | null; today: string;
  onDone: (message: string) => void;
}> = ({ taskId, mgmt, status, progress, dueDate, today, onDone }) => {
  const [open, setOpen] = useState<Open>(null);
  const [kind, setKind] = useState<TaskNoteKind>('FEEDBACK');
  const [body, setBody] = useState('');
  const [reason, setReason] = useState('');
  const [toProgress, setToProgress] = useState<string>('');
  const [due, setDue] = useState(dueDate && dueDate >= today ? dueDate : today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setBody(''); setReason(''); setToProgress(''); setOpen(null);
      onDone(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that.');
    } finally {
      setBusy(false);
    }
  };

  const sendNote = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = taskNoteSchema.safeParse({ kind, body });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check what you wrote.'); return; }
    void run(() => workTasksApi.addNote(taskId, parsed.data), `${KIND_LABEL[kind]} sent. The employee has been told.`);
  };
  const reopen = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = taskReopenSchema.safeParse({ reason, progress: toProgress.trim() === '' ? null : Number(toProgress) });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the reason.'); return; }
    void run(() => workTasksApi.reopen(taskId, parsed.data), 'Task reopened. It is In progress again and the employee has been told.');
  };
  const changeDue = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = taskDueDateSchema.safeParse({ dueDate: due, reason });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the date.'); return; }
    void run(() => workTasksApi.setDueDate(taskId, { dueDate: parsed.data.dueDate, reason: parsed.data.reason ?? undefined }), 'Due date changed. The employee has been told.');
  };
  const toggle = (o: Exclude<Open, null>) => { setOpen(cur => (cur === o ? null : o)); setError(null); };

  return (
    <div className="space-y-3" data-testid="manage-panel" data-no-open>
      <div className="flex flex-wrap gap-2">
        {mgmt.canComment && <button type="button" className={open === 'NOTE' ? primary : outline} aria-expanded={open === 'NOTE'} onClick={() => toggle('NOTE')} data-testid="manage-note"><MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> Comment, feedback or changes</button>}
        {mgmt.canChangeDueDate && <button type="button" className={open === 'DUE' ? primary : outline} aria-expanded={open === 'DUE'} onClick={() => toggle('DUE')} data-testid="manage-due"><CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> Change due date</button>}
        {mgmt.canReopen && <button type="button" className={open === 'REOPEN' ? primary : caution} aria-expanded={open === 'REOPEN'} onClick={() => toggle('REOPEN')} data-testid="manage-reopen"><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reopen task</button>}
        <a href="#ws-updates" className={outline} onClick={e => { e.preventDefault(); document.getElementById('ws-updates')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>View complete work history</a>
      </div>
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">{error}</p>}

      {open === 'NOTE' && (
        <form onSubmit={sendNote} className="space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/30 p-3.5" aria-label="Write to the employee">
          <div role="radiogroup" aria-label="What are you sending" className="flex flex-wrap gap-1.5">
            {(['COMMENT', 'FEEDBACK', 'CHANGES_REQUESTED'] as const).map(k => {
              const off = k === 'CHANGES_REQUESTED' && !mgmt.canRequestChanges;
              return (
                <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={off} title={off ? 'The task is completed: reopen it to ask for changes' : undefined}
                  onClick={() => setKind(k)} className={`rounded-full border px-3 py-1 text-xs font-bold disabled:opacity-40 ${kind === k ? 'border-blue-300 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-600'}`}>
                  {KIND_LABEL[k]}
                </button>
              );
            })}
          </div>
          <label className="block text-[11px] font-semibold text-slate-600">Message to the employee *
            <textarea className={`${field} mt-1`} rows={3} maxLength={2000} value={body} onChange={e => setBody(e.target.value)} data-testid="manage-note-body"
              placeholder={kind === 'CHANGES_REQUESTED' ? 'What should be changed?' : kind === 'FEEDBACK' ? 'How is the work going?' : 'Add a comment'} />
          </label>
          <div className="flex justify-end"><button type="submit" className={primary} disabled={busy} data-testid="manage-note-send"><Send className="h-3.5 w-3.5" aria-hidden="true" /> {busy ? 'Sending…' : `Send ${KIND_LABEL[kind].toLowerCase()}`}</button></div>
        </form>
      )}

      {open === 'DUE' && (
        <form onSubmit={changeDue} className="space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/30 p-3.5" aria-label="Change the due date">
          <p className="text-[11px] text-slate-600">Now due {fmtDate(dueDate)}. The employee is told about the new date.</p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[180px_1fr]">
            <label className="block text-[11px] font-semibold text-slate-600">New due date *<input type="date" className={`${field} mt-1`} value={due} min={today} onChange={e => setDue(e.target.value)} data-testid="manage-due-date" /></label>
            <label className="block text-[11px] font-semibold text-slate-600">Reason (optional)<input className={`${field} mt-1`} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
          </div>
          <div className="flex justify-end"><button type="submit" className={primary} disabled={busy} data-testid="manage-due-save">{busy ? 'Saving…' : 'Save due date'}</button></div>
        </form>
      )}

      {open === 'REOPEN' && (
        <form onSubmit={reopen} className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/40 p-3.5" aria-label="Reopen the task">
          <p className="text-[11px] text-slate-600">The task goes back to <strong>In progress</strong>. The employee&apos;s earlier updates stay as they are. It is {status === 'COMPLETED' ? 'Completed' : 'Not completed'} at {progress}% now.</p>
          <label className="block text-[11px] font-semibold text-slate-600">Why is it reopened? *
            <textarea className={`${field} mt-1`} rows={2} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} data-testid="manage-reopen-reason" />
          </label>
          <label className="block text-[11px] font-semibold text-slate-600 sm:max-w-xs">Progress after reopening, 0 to 99 (optional)
            <input type="number" min={0} max={99} className={`${field} mt-1`} value={toProgress} placeholder={String(Math.min(progress, 99))} onChange={e => setToProgress(e.target.value)} />
          </label>
          <div className="flex justify-end"><button type="submit" className={caution} disabled={busy} data-testid="manage-reopen-save">{busy ? 'Reopening…' : 'Reopen task'}</button></div>
        </form>
      )}
    </div>
  );
};
