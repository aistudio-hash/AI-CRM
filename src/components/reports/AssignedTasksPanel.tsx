import React, { useId, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, ClipboardList } from 'lucide-react';
import { dailyTaskProgressSchema, DAILY_TASK_PROGRESS_STATUSES, type DailyTaskProgressInput, type DailyTaskProgressStatus } from '../../../shared/validation';
import { ApiError } from '../../lib/api/client';
import { btn, ErrorBanner, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';
import { dateLabel } from './reportUi';

/**
 * The Daily Report's "Assigned tasks" section (20270326000100), the same for every department and for AI Studio. It sits next to the three
 * report fields and never decides whether the report can be submitted:
 *   - no tasks: one line says so and the report is written as usual;
 *   - each task: its name, project or customer, who assigned it and when, the deadline, the status and the progress;
 *   - Update Progress opens a form inside the card (no other page, no reload). Save Progress writes to the task's own record through the
 *     caller's onSave (the existing task functions), then the caller reloads its list, so the new figures show here and everywhere else.
 * What was typed in the report fields is not touched: they are separate state in the caller.
 */
export interface DailyTaskCard {
  id: string;
  title: string;
  /** a project (AI Studio) or the customer a work task is about */
  context?: { label: 'Project' | 'Customer'; value: string } | null;
  assignedBy?: string | null;
  assignedAt?: string | null;
  dueDate?: string | null;
  status: string;
  statusLabel: string;
  progress: number;
  canUpdate: boolean;
  lastUpdateNote?: string | null;
}

const STATUS_LABEL: Record<DailyTaskProgressStatus, string> = { IN_PROGRESS: 'In Progress', ON_HOLD: 'On Hold', COMPLETED: 'Completed' };
const TONE: Record<string, string> = {
  ASSIGNED: 'bg-slate-100 text-slate-700', IN_PROGRESS: 'bg-sky-50 text-sky-800', ON_HOLD: 'bg-amber-50 text-amber-800', BLOCKED: 'bg-amber-50 text-amber-800',
  COMPLETED: 'bg-emerald-50 text-emerald-800', NOT_COMPLETED: 'bg-rose-50 text-rose-700'
};
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message.replace(/^[A-Z_]+:\s*/, '') : 'The progress could not be saved. Please try again.');

type FormState = { status: DailyTaskProgressStatus; progress: string; workCompleted: string; workPending: string; remarks: string };
const startOf = (t: DailyTaskCard): FormState => ({
  status: t.status === 'ON_HOLD' || t.status === 'BLOCKED' ? 'ON_HOLD' : 'IN_PROGRESS',
  progress: String(Math.min(99, Math.max(0, t.progress))), workCompleted: '', workPending: '', remarks: ''
});

const ProgressForm: React.FC<{ task: DailyTaskCard; onSave: (input: DailyTaskProgressInput) => Promise<void>; onCancel: () => void }> = ({ task, onSave, onCancel }) => {
  const uid = useId();
  const [f, setF] = useState<FormState>(() => startOf(task));
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => { setF(x => ({ ...x, [k]: v })); setErrors(x => ({ ...x, [k]: undefined })); setProblem(''); };
  // Completed is 100%, and 100% is Completed: the two follow each other so the form never asks for an impossible pair
  const setStatus = (s: DailyTaskProgressStatus) => setF(x => ({ ...x, status: s, progress: s === 'COMPLETED' ? '100' : x.progress === '100' ? '99' : x.progress }));
  const setProgress = (v: string) => { set('progress', v); if (v === '100') setF(x => ({ ...x, progress: v, status: 'COMPLETED' })); };

  const save = async () => {
    if (saving) return;
    const parsed = dailyTaskProgressSchema.safeParse(f);
    if (!parsed.success) {
      const e: Partial<Record<keyof FormState, string>> = {};
      for (const i of parsed.error.issues) e[i.path[0] as keyof FormState] ??= i.message;
      setErrors(e);
      return;
    }
    setSaving(true);
    setProblem('');
    try {
      await onSave(parsed.data);
    } catch (err) {
      // what was typed stays in the form
      setProblem(errText(err));
    } finally {
      setSaving(false);
    }
  };
  const onHold = f.status === 'ON_HOLD';
  return (
    // Enter in a one-line field must not submit the daily report around it
    <div className="mt-3 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3" data-testid="task-progress-form"
      onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-progress`} className="block text-xs font-semibold text-slate-700">Progress (%) <span className="text-rose-600">*</span></label>
          <div className="mt-1 flex items-center gap-2">
            <input id={`${uid}-progress-range`} type="range" min={0} max={100} step={5} value={Number(f.progress) || 0} onChange={e => setProgress(e.target.value)}
              className="flex-1 accent-indigo-600" aria-label="Progress slider" disabled={saving} />
            <input id={`${uid}-progress`} type="number" inputMode="numeric" min={0} max={100} className={`${inputCls} w-20`} value={f.progress}
              onChange={e => setProgress(e.target.value)} aria-invalid={!!errors.progress} disabled={saving} data-testid="task-progress-input" />
          </div>
          {errors.progress ? <p className="mt-1 text-xs text-rose-700">{errors.progress}</p> : null}
        </div>
        <div>
          <label htmlFor={`${uid}-status`} className="block text-xs font-semibold text-slate-700">Status <span className="text-rose-600">*</span></label>
          <select id={`${uid}-status`} className={`${selectCls} mt-1 w-full`} value={f.status} onChange={e => setStatus(e.target.value as DailyTaskProgressStatus)} disabled={saving} data-testid="task-status-select">
            {DAILY_TASK_PROGRESS_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          {errors.status ? <p className="mt-1 text-xs text-rose-700">{errors.status}</p> : null}
        </div>
      </div>
      <div>
        <label htmlFor={`${uid}-done`} className="block text-xs font-semibold text-slate-700">Work completed on this task {onHold ? <span className="font-normal text-slate-500">(optional)</span> : <span className="text-rose-600">*</span>}</label>
        <textarea id={`${uid}-done`} rows={2} maxLength={600} className={`${inputCls} mt-1`} value={f.workCompleted} onChange={e => set('workCompleted', e.target.value)} aria-invalid={!!errors.workCompleted} disabled={saving} data-testid="task-work-completed" />
        {errors.workCompleted ? <p className="mt-1 text-xs text-rose-700">{errors.workCompleted}</p> : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-left`} className="block text-xs font-semibold text-slate-700">Work pending on this task <span className="font-normal text-slate-500">(optional)</span></label>
          <textarea id={`${uid}-left`} rows={2} maxLength={600} className={`${inputCls} mt-1`} value={f.workPending} onChange={e => set('workPending', e.target.value)} disabled={saving} />
        </div>
        <div>
          <label htmlFor={`${uid}-remarks`} className="block text-xs font-semibold text-slate-700">{onHold ? <>Why is it on hold? <span className="text-rose-600">*</span></> : <>Remarks <span className="font-normal text-slate-500">(optional)</span></>}</label>
          <textarea id={`${uid}-remarks`} rows={2} maxLength={600} className={`${inputCls} mt-1`} value={f.remarks} onChange={e => set('remarks', e.target.value)} aria-invalid={!!errors.remarks} disabled={saving} data-testid="task-remarks" />
          {errors.remarks ? <p className="mt-1 text-xs text-rose-700">{errors.remarks}</p> : null}
        </div>
      </div>
      {problem ? <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700" data-testid="task-progress-error">{problem}</div> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="button" className={btn.primary} onClick={() => void save()} disabled={saving} aria-busy={saving} data-testid="task-progress-save">{saving ? 'Saving…' : 'Save Progress'}</button>
      </div>
    </div>
  );
};

export const AssignedTasksPanel: React.FC<{
  tasks: DailyTaskCard[] | null;
  error?: string;
  onRetry?: () => void;
  onSave: (taskId: string, input: DailyTaskProgressInput) => Promise<void>;
  /** optional: tick tasks to mention them in the report (the work report keeps the list) */
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  selectLabel?: string;
  hint?: React.ReactNode;
  /** shown instead of the no-tasks line when the person has tasks but none is listed (a search that matches nothing) */
  emptyText?: string;
}> = ({ tasks, error, onRetry, onSave, selected, onToggle, selectLabel = 'Include in this report', hint, emptyText }) => {
  const [open, setOpen] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <section className="rounded-xl border border-slate-200 p-3 space-y-2" aria-labelledby="assigned-tasks-heading" data-testid="assigned-tasks-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="assigned-tasks-heading" className="text-sm font-bold text-slate-900 flex items-center gap-1.5"><ClipboardList className="w-4 h-4 text-indigo-600" aria-hidden /> Assigned tasks</h3>
        {tasks && tasks.length ? <span className="text-xs text-slate-500">{tasks.length} task{tasks.length === 1 ? '' : 's'}</span> : null}
      </div>
      {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
      {error ? <ErrorBanner message={error} onRetry={onRetry} /> : null}
      {!tasks && !error ? <Spinner label="Loading your tasks…" /> : null}
      {tasks && tasks.length === 0 ? (
        emptyText ? <p className="text-sm text-slate-500">{emptyText}</p>
          : <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-600" data-testid="no-assigned-tasks">No assigned tasks available. You can still submit your daily report.</p>
      ) : null}
      {tasks && tasks.length ? (
        <ul className="space-y-2" data-testid="assigned-task-cards">
          {tasks.map(t => (
            <li key={t.id} className="rounded-xl border border-slate-200 bg-white p-3" data-testid="assigned-task-card">
              <div className="flex flex-wrap items-start gap-2">
                {onToggle ? (
                  <input type="checkbox" className="mt-1 h-4 w-4" checked={!!selected?.has(t.id)} onChange={() => onToggle(t.id)} aria-label={`${selectLabel}: ${t.title}`} />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 break-words">{t.title}</p>
                  <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs text-slate-600 sm:grid-cols-2">
                    {t.context ? <div><dt className="inline font-medium text-slate-500">{t.context.label}: </dt><dd className="inline">{t.context.value}</dd></div> : null}
                    <div><dt className="inline font-medium text-slate-500">Assigned by: </dt><dd className="inline">{t.assignedBy ?? '–'}</dd></div>
                    <div><dt className="inline font-medium text-slate-500">Assigned on: </dt><dd className="inline">{t.assignedAt ? dateLabel(t.assignedAt) : '–'}</dd></div>
                    <div><dt className="inline font-medium text-slate-500">Deadline: </dt><dd className="inline">{t.dueDate ? dateLabel(t.dueDate) : 'No deadline'}</dd></div>
                  </dl>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[t.status] ?? TONE.ASSIGNED}`} data-testid="task-status">{t.statusLabel}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <div className="flex min-w-[10rem] flex-1 items-center gap-2">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={t.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Progress of ${t.title}`}>
                    <div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.min(100, Math.max(0, t.progress))}%` }} />
                  </div>
                  <span className="text-xs font-semibold tabular-nums text-slate-700" data-testid="task-progress">{t.progress}%</span>
                </div>
                {saved === t.id && open !== t.id ? <span role="status" className="inline-flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> Progress saved</span> : null}
                {t.canUpdate ? (
                  <button type="button" className={btn.secondary} aria-expanded={open === t.id} onClick={() => { setSaved(null); setOpen(o => (o === t.id ? null : t.id)); }} data-testid="task-update-progress">
                    {open === t.id ? <ChevronUp className="w-3.5 h-3.5" aria-hidden /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden />} Update Progress
                  </button>
                ) : t.status === 'COMPLETED' ? <span className="text-xs text-slate-500">Completed</span> : null}
              </div>
              {open === t.id ? (
                <ProgressForm task={t} onCancel={() => setOpen(null)} onSave={async input => { await onSave(t.id, input); setOpen(null); setSaved(t.id); }} />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
};
