import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { AiStudioDailyReportOptions, AiStudioDailyReportPreview, AiStudioReportContext, AiStudioReportDetail } from '../../../shared/contracts';
import { aiStudioDailyReportSchema } from '../../../shared/validation';
import { ReportWordFields, reportWordsWithinLimits } from '../common/ReportWordFields';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { ApiError, errorMessage } from '../../lib/api/client';
import { confirmAction, toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { TaskDialog } from './AiStudioTasks';
import { notifyAiStudioChanged } from './aiStudioEvents';
import { ReportWorkView, WorkSummary } from './ReportWork';
import { TASK_STATUS_LABELS, dateText, todayIso, useLoad } from './ui';
import { AssignedTasksPanel, type DailyTaskCard } from '../reports/AssignedTasksPanel';
import type { DailyTaskProgressInput } from '../../../shared/validation';

/** (20270326000100) Update Progress from the Daily Report goes to the task's own record (ai_studio_task_update): its one note carries the three answers. */
const progressNote = (i: DailyTaskProgressInput) => [
  i.workCompleted ? `Work completed: ${i.workCompleted}` : '', i.workPending ? `Work pending: ${i.workPending}` : '',
  i.remarks ? `${i.status === 'ON_HOLD' ? 'On hold because' : 'Remarks'}: ${i.remarks}` : ''
].filter(Boolean).join('\n');

/**
 * The consolidated daily report (20270219000100): one report for the day, built from the work the person ALREADY recorded on their tasks.
 * They pick the tasks (any of their projects); the completion details, work updates and links of that date are fetched from the task history and
 * shown read-only. They only type what is not in the tasks (additional work, pending work, blockers, tomorrow's plan, remarks). Nothing of the tasks
 * is copied into the report: it keeps references, and on submit exactly the entries shown here.
 */
type Extra = Record<'workCompleted' | 'pendingWork' | 'blockers' | 'tomorrowPlan' | 'remarks', string>;
const NO_EXTRA: Extra = { workCompleted: '', pendingWork: '', blockers: '', tomorrowPlan: '', remarks: '' };
const extraOf = (r?: AiStudioReportDetail): Extra => ({
  workCompleted: r?.workCompleted ?? '', pendingWork: r?.pendingWork ?? '', blockers: r?.blockers ?? '', tomorrowPlan: r?.tomorrowPlan ?? '', remarks: r?.remarks ?? ''
});

export const DailyReportForm: React.FC<{ existing?: AiStudioReportDetail; onDone: (r: AiStudioReportDetail) => void; onCancel?: () => void }> = ({ existing, onDone, onCancel }) => {
  const ctx = useLoad<AiStudioReportContext>(() => aiStudioApi.reportContext(), []);
  const [editing, setEditing] = useState<AiStudioReportDetail | undefined>(existing);
  const [date, setDate] = useState(existing?.reportDate ?? todayIso());
  const [selected, setSelected] = useState<string[]>(() => existing?.work?.map(w => w.taskId) ?? []);
  const [text, setText] = useState<Extra>(() => extraOf(existing));
  // (20270308000100, 20270312000100) the form asks the three fields of every department: Work Completed (required, 10 to 150 words), Work Pending (150 since 20270319000100),
  // Additional Note (50, stored as remarks). The Daily Work Description, the challenges and tomorrow's plan of an older report are kept as they are (sent back
  // unchanged), never asked for.
  const withinLimits = reportWordsWithinLimits(text);
  const [attempted, setAttempted] = useState(false);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  const [error, setError] = useState('');
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);
  // one submission at a time, even for two clicks before the button is re-rendered as disabled
  const running = useRef(false);

  const options = useLoad<AiStudioDailyReportOptions>(() => aiStudioApi.dailyReportOptions(date), [date]);
  // a task that is not offered for the new date is dropped from the choice
  useEffect(() => {
    if (!options.data) return;
    const ids = new Set(options.data.tasks.map(t => t.id));
    setSelected(prev => (prev.every(id => ids.has(id)) ? prev : prev.filter(id => ids.has(id))));
  }, [options.data]);

  // the preview follows the choice (debounced; an older answer never replaces a newer one)
  const [preview, setPreview] = useState<AiStudioDailyReportPreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const seq = useRef(0);
  const key = `${date}|${selected.join(',')}|${previewVersion}`;
  useEffect(() => {
    const mine = ++seq.current;
    if (selected.length === 0) { setPreview(null); setPreviewError(''); setPreviewLoading(false); return; }
    setPreviewLoading(true);
    const t = window.setTimeout(() => {
      aiStudioApi.dailyReportPreview(date, selected)
        .then(p => { if (mine === seq.current) { setPreview(p); setPreviewError(''); } })
        .catch(err => { if (mine === seq.current) setPreviewError(errorMessage(err)); })
        .finally(() => { if (mine === seq.current) setPreviewLoading(false); });
    }, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const tasks = options.data?.tasks ?? [];
  const q = search.trim().toLowerCase();
  const groups = useMemo(() => {
    const out: { projectId: string; projectName: string; tasks: typeof tasks }[] = [];
    for (const t of tasks) {
      if (q && !t.title.toLowerCase().includes(q) && !t.projectName.toLowerCase().includes(q)) continue;
      const g = out.find(x => x.projectId === t.projectId);
      if (g) g.tasks.push(t); else out.push({ projectId: t.projectId, projectName: t.projectName, tasks: [t] });
    }
    return out;
  }, [tasks, q]);
  const toggle = (id: string) => { setError(''); setSelected(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])); };

  const openExisting = async (id: string) => {
    try {
      const r = await aiStudioApi.report(id);
      setEditing(r);
      setSelected(r.work?.map(w => w.taskId) ?? []);
      setText(extraOf(r));
      setError('');
    } catch (err) { setError(errorMessage(err)); }
  };

  const save = async (submit: boolean) => {
    if (running.current) return;
    const body = {
      reportDate: date, taskIds: selected, ...text, workDescription: editing?.workDescription ?? undefined, submit,
      expectedUpdateIds: submit ? (preview?.updateIds ?? []) : undefined
    };
    if (submit) setAttempted(true);
    const parsed = aiStudioDailyReportSchema.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    if (submit) {
      // (20270326000100) Submit is never silently disabled: each reason is said next to the button
      if (!ctx.data?.hasReviewer) { setError('Nobody can review your report yet: you have no Team Lead and no Department Head is set. Ask HR or the Super Admin. You can save a draft meanwhile.'); return; }
      if (selected.length > 0 && previewError) { setError('Your work on the selected tasks could not be loaded. Retry it above, or untick the tasks and describe the work instead.'); return; }
      if (selected.length > 0 && (previewLoading || !preview)) { setError('The report is still being prepared. Try again in a moment.'); return; }
      const s = preview?.summary;
      const ok = await confirmAction({
        title: 'Submit Daily Report?',
        description: `It will be shared with ${ctx.data?.reviewer ?? 'your reviewer'} for review.`,
        details: s
          ? [`${s.projects} project${s.projects === 1 ? '' : 's'}`, `${s.tasks} task${s.tasks === 1 ? '' : 's'}`, `${s.updates} recorded work update${s.updates === 1 ? '' : 's'}`, `${s.links} submitted link${s.links === 1 ? '' : 's'}`]
          : ['No specific task: your description of the work'],
        confirmLabel: 'Confirm submission',
        cancelLabel: 'Review report'
      });
      if (!ok) return;
    }
    running.current = true;
    setSaving(submit ? 'submit' : 'draft');
    setError('');
    try {
      const saved = editing ? await aiStudioApi.updateDailyReport(editing.id, body) : await aiStudioApi.createDailyReport(body);
      notifyAiStudioChanged();
      toast.success(submit ? 'Daily report submitted.' : 'Draft saved.');
      onDone(saved);
    } catch (err) {
      // the tasks changed while the report was open: show the fresh work and let the person confirm again (what they typed is kept)
      if (err instanceof ApiError && /updated while you were preparing/i.test(err.message)) setPreviewVersion(v => v + 1);
      setError(errorMessage(err));
      setSaving(null);
    } finally {
      running.current = false;
    }
  };

  // (20270326000100) Update Progress on a task from this page: the task's record, then the list and the fetched work are read again; what was typed stays
  const saveProgress = async (taskId: string, i: DailyTaskProgressInput) => {
    await aiStudioApi.updateTask(taskId, { status: i.status, progress: i.status === 'COMPLETED' ? 100 : i.progress, note: progressNote(i) || undefined });
    notifyAiStudioChanged();
    options.reload();
    setPreviewVersion(v => v + 1);
  };
  const cards: DailyTaskCard[] | null = options.data ? groups.flatMap(g => g.tasks).map(t => ({
    id: t.id, title: t.title, context: { label: 'Project', value: t.crossTeam ? `${t.projectName} (cross-team)` : t.projectName }, assignedBy: t.assignedByName,
    assignedAt: t.assignedAt ?? null, dueDate: t.dueDate ?? null, status: t.status, statusLabel: TASK_STATUS_LABELS[t.status] ?? t.status, progress: t.progress,
    canUpdate: t.canUpdate ?? t.status !== 'COMPLETED'
  })) : null;

  if (ctx.loading && !ctx.data) return <Spinner label="Loading the report form…" />;
  if (ctx.error) return <ErrorBanner message={ctx.error} onRetry={ctx.reload} />;
  const returnedNote = editing?.status === 'RETURNED_BY_TL' ? editing.tlComment : editing?.status === 'RETURNED_BY_DH' ? editing.dhComment : null;
  const existingId = !editing ? options.data?.existingReportId : null;
  return (
    <form onSubmit={e => { e.preventDefault(); void save(true); }} aria-label="Daily report" className="space-y-4">
      {returnedNote && (
        <div role="status" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <strong>{editing?.status === 'RETURNED_BY_TL' ? 'Your Team Lead' : 'The Department Head'} returned this report:</strong> {returnedNote}
        </div>
      )}

      {/* 1. Report information */}
      <Card className="p-5 space-y-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">{editing && editing.status !== 'DRAFT' ? 'Correct your Daily Report' : 'Daily Report'}</h2>
          <p className="text-xs text-slate-500">Pick the tasks you worked on and say what you completed today. Your Team Lead reviews it.</p>
        </div>
        <div className="grid sm:grid-cols-3 gap-3 items-end">
          <Field label="Report date" htmlFor="ai-dr-date" required>
            <input id="ai-dr-date" type="date" className={fieldCls} value={date} min={new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10)} max={ctx.data?.today ?? todayIso()}
              disabled={!!editing && editing.status !== 'DRAFT'} onChange={e => { setError(''); setDate(e.target.value); }} />
          </Field>
          <p className="sm:col-span-2 text-xs text-slate-500">
            {ctx.data?.role === 'LEAD' ? 'Team Lead' : 'Team Member'} · {!ctx.data?.hasReviewer ? 'there is nobody to review this report yet; you can save a draft.' : `reviewed by ${ctx.data.reviewer}${ctx.data.route === 'TEAM_LEAD' ? '; once approved, it is sent to HR' : ''}.`}
          </p>
        </div>
        {existingId && (
          <div role="status" className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 flex flex-wrap items-center gap-2">
            You already have a daily report for {dateText(date)}.
            <button type="button" className="font-bold underline" onClick={() => void openExisting(existingId)}>Open it</button>
          </div>
        )}
      </Card>

      {/* 2. Select tasks */}
      <Card className="p-5 space-y-3">
        {tasks.length > 0 && <label className="relative block">
          <span className="sr-only">Search your tasks</span>
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input type="search" className={`${fieldCls} pl-9`} placeholder="Search tasks or projects" value={search} onChange={e => setSearch(e.target.value)} />
        </label>}
        {/* (20270326000100) the assigned tasks, each with Update Progress on this page; ticking one adds its recorded work to the report */}
        <AssignedTasksPanel tasks={options.error ? null : cards} error={options.error || undefined} onRetry={options.reload} onSave={saveProgress}
          selected={new Set(selected)} onToggle={toggle} selectLabel="I worked on this task" emptyText={tasks.length ? 'No task matches your search.' : undefined}
          hint={tasks.length ? `Tick the tasks you worked on ${dateText(date)} (${selected.length} selected): their recorded work is added below. Updating a task is optional and does not submit the report.` : undefined} />
        {selected.length === 0 && tasks.length > 0 && <p className="text-xs text-slate-500">No task selected: the report is for work without a specific task (meetings, research). Describe it below.</p>}
      </Card>

      {/* 3. Automatically fetched work */}
      {selected.length > 0 && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900">Your work on {dateText(date)}</h3>
            <span className="text-xs font-semibold text-slate-500">Automatically fetched from task records</span>
          </div>
          {previewError && <ErrorBanner message={previewError} onRetry={() => setPreviewVersion(v => v + 1)} />}
          {previewLoading && !preview && <Spinner label="Fetching your task updates…" />}
          {preview && (
            <div className={previewLoading ? 'opacity-60' : ''} aria-busy={previewLoading}>
              <ReportWorkView work={preview.work} onOpenTask={setOpenTask} />
            </div>
          )}
        </Card>
      )}

      {/* 4. The report: the three fields of every department (20270308000100, 20270312000100), then the summary and the actions */}
      <Card className="p-5 space-y-4">
        <ReportWordFields idPrefix="ai-dr" values={text} inputClassName={textareaCls} showMinimum={attempted} heading="Your report"
          description={selected.length === 0 ? 'Write what you completed today. Work Pending and the Additional Note are optional.'
            : 'The work recorded on your tasks is shown above (open a task to correct it). Summarise what you completed today.'}
          onChange={(k, v) => { setText(t => ({ ...t, [k]: v })); setError(''); }} />
        {preview && selected.length > 0 && <WorkSummary s={preview.summary} />}
        {error && <ErrorBanner message={error} />}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
          {onCancel && <button type="button" className={ghostBtn} disabled={!!saving} onClick={onCancel}>Cancel</button>}
          <button type="button" className={ghostBtn} disabled={!!saving} onClick={() => void save(false)}>{saving === 'draft' ? 'Saving…' : 'Save draft'}</button>
          <button type="submit" className={primaryBtn} disabled={!!saving || !withinLimits} aria-busy={saving === 'submit'}
            data-testid="daily-submit">{saving === 'submit' ? 'Submitting…' : 'Submit Daily Report'}</button>
        </div>
      </Card>
      {openTask && <TaskDialog id={openTask} onClose={() => setOpenTask(null)} onChanged={() => setPreviewVersion(v => v + 1)} />}
    </form>
  );
};
