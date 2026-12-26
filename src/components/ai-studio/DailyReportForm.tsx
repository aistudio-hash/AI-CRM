import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { AiStudioDailyReportOptions, AiStudioReportContext, AiStudioReportDetail } from '../../../shared/contracts';
import { aiStudioDailyReportSchema } from '../../../shared/validation';
import { ReportWordFields, reportWordsWithinLimits } from '../common/ReportWordFields';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Card, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { notifyAiStudioChanged } from './aiStudioEvents';
import { helpingText } from './reportEntryText';
import { DeadlineBadge, deadlineStatus } from './reportTasks';
import { dateText, todayIso, useLoad } from './ui';

/**
 * The daily report on one page (20270620000100): tick the tasks, write Work Completed and Work Pending, set each task's progress, submit. The report and
 * the progress are saved together by the database. Nothing about stages, reviews, tests, releases or sign-off is asked: those records stay on the tasks.
 * The work recorded on the tasks (and the person's ticket updates of the day) still joins the report by itself.
 */
type Extra = Record<'workCompleted' | 'pendingWork' | 'blockers' | 'tomorrowPlan' | 'remarks', string>;
const extraOf = (r?: AiStudioReportDetail): Extra => ({
  workCompleted: r?.workCompleted ?? '', pendingWork: r?.pendingWork ?? '', blockers: r?.blockers ?? '', tomorrowPlan: r?.tomorrowPlan ?? '', remarks: r?.remarks ?? ''
});
type Task = AiStudioDailyReportOptions['tasks'][number];
const closed = (t: Task) => t.status === 'COMPLETED' || t.status === 'CANCELLED';

export const DailyReportForm: React.FC<{ existing?: AiStudioReportDetail; onDone: (r: AiStudioReportDetail) => void; onCancel?: () => void }> = ({ existing, onDone, onCancel }) => {
  const ctx = useLoad<AiStudioReportContext>(() => aiStudioApi.reportContext(), []);
  const [editing, setEditing] = useState<AiStudioReportDetail | undefined>(existing);
  const [date, setDate] = useState(existing?.reportDate ?? todayIso());
  const [selected, setSelected] = useState<string[]>(() => existing?.work?.map(w => w.taskId) ?? []);
  // what an older report has besides the two fields (a note, challenges, tomorrow's plan, a description) is sent back unchanged, never asked for
  const [text, setText] = useState<Extra>(() => extraOf(existing));
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [attempted, setAttempted] = useState(false);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // (20270506000100) a Team Lead's own report goes straight to HR: no Department Head has to exist for it
  const canSubmit = !!ctx.data?.hasReviewer || ctx.data?.role === 'LEAD';

  const options = useLoad<AiStudioDailyReportOptions>(() => aiStudioApi.dailyReportOptions(date), [date]);
  // a task that is not offered for the new date is dropped from the choice
  useEffect(() => {
    if (!options.data) return;
    const ids = new Set(options.data.tasks.map(t => t.id));
    setSelected(prev => (prev.every(id => ids.has(id)) ? prev : prev.filter(id => ids.has(id))));
  }, [options.data]);

  const tasks = options.data?.tasks ?? [];
  const q = search.trim().toLowerCase();
  const shown = useMemo(() => tasks.filter(t => !q || t.title.toLowerCase().includes(q) || t.projectName.toLowerCase().includes(q)), [tasks, q]);
  const chosen = tasks.filter(t => selected.includes(t.id));
  // before the migration the database does not take the progress with the report: the section is not shown
  const asksProgress = !!options.data?.progressInForm;
  const toggle = (id: string) => { setError(''); setSelected(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])); };
  const setTask = (id: string, value: number) => { setError(''); setProgress(p => ({ ...p, [id]: Math.min(100, Math.max(0, Math.round(value) || 0)) })); };

  const openExisting = async (id: string) => {
    try {
      const r = await aiStudioApi.report(id);
      if (!r.canEdit) { setError('This report is already submitted. To correct its text, open Previous Reports.'); return; }
      setEditing(r);
      setSelected(r.work?.map(w => w.taskId) ?? []);
      setText(extraOf(r));
      setError('');
    } catch (err) { setError(errorMessage(err)); }
  };

  const submit = async () => {
    setAttempted(true);
    const body = {
      reportDate: date, taskIds: selected, ...text, workDescription: editing?.workDescription ?? undefined, submit: true,
      // only what the person changed: a task somebody updated meanwhile is not set back
      ...(asksProgress ? { taskProgress: chosen.filter(t => !t.helping && !closed(t) && (progress[t.id] ?? t.progress) !== t.progress).map(t => ({ taskId: t.id, progress: progress[t.id] })) } : {})
    };
    const parsed = aiStudioDailyReportSchema.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Please check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      const saved = editing ? await aiStudioApi.updateDailyReport(editing.id, body) : await aiStudioApi.createDailyReport(body);
      notifyAiStudioChanged();
      toast.success('Daily report submitted.');
      onDone(saved);
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  if (ctx.loading && !ctx.data) return <Spinner label="Loading the report form…" />;
  if (ctx.error) return <ErrorBanner message={ctx.error} onRetry={ctx.reload} />;
  const returnedNote = editing?.status === 'RETURNED_BY_TL' ? editing.tlComment : editing?.status === 'RETURNED_BY_DH' ? editing.dhComment : null;
  const existingId = !editing ? options.data?.existingReportId : null;
  const tickets = options.data?.ticketUpdatesOnDate ?? 0;
  return (
    <form onSubmit={e => { e.preventDefault(); void submit(); }} aria-label="Daily report" className="max-w-3xl space-y-4">
      {returnedNote && (
        <div role="status" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <strong>{editing?.status === 'RETURNED_BY_TL' ? 'Your Team Lead' : 'The Department Head'} returned this report:</strong> {returnedNote}
        </div>
      )}
      <Card className="p-4 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">{editing && editing.status !== 'DRAFT' ? 'Correct your daily report' : 'Daily report'}</h2>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Date
            <input id="ai-dr-date" type="date" aria-label="Report date" className={`${fieldCls} !w-auto`} value={date} min={new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10)}
              max={ctx.data?.today ?? todayIso()} disabled={!!editing && editing.status !== 'DRAFT'} onChange={e => { if (e.target.value) { setError(''); setProgress({}); setDate(e.target.value); } }} />
          </label>
        </div>
        {existingId && (
          <div role="status" className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 flex flex-wrap items-center gap-2">
            You already have a daily report for {dateText(date)}.
            <button type="button" className="font-bold underline" onClick={() => void openExisting(existingId)}>Open it</button>
          </div>
        )}

        <section className="space-y-2" aria-labelledby="ai-dr-tasks">
          <div className="flex items-baseline justify-between gap-2">
            <h3 id="ai-dr-tasks" className="text-sm font-bold text-slate-900">Assigned tasks</h3>
            <span className="text-xs text-slate-500">{selected.length} selected</span>
          </div>
          {tasks.length > 8 && (
            <label className="relative block">
              <span className="sr-only">Search your tasks</span>
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input type="search" className={`${fieldCls} pl-9`} placeholder="Search tasks" value={search} onChange={e => setSearch(e.target.value)} />
            </label>
          )}
          {options.error && <ErrorBanner message={options.error} onRetry={options.reload} />}
          {options.loading && !options.data && <Spinner label="Loading your tasks…" />}
          {options.data && tasks.length === 0 && <p className="text-sm text-slate-500">You have no task open on {dateText(date)}. Write what you did below.</p>}
          {shown.length > 0 && (
            <ul className="max-h-80 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100" aria-label="Your assigned tasks">
              {shown.map(t => (
                <li key={t.id}>
                  <label className="flex items-start gap-3 px-3 py-2.5 hover:bg-slate-50 cursor-pointer">
                    <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300" checked={selected.includes(t.id)} onChange={() => toggle(t.id)} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-slate-900 break-words">{t.title}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                        {t.dueDate !== undefined && <span>{t.dueDate ? `Deadline ${dateText(t.dueDate)}` : 'Deadline not set'}</span>}
                        {t.dueDate && <DeadlineBadge status={deadlineStatus(t, todayIso())} />}
                        {t.helping && <span className="font-semibold text-indigo-800" data-testid="option-helping">{helpingText(t.assigneeName)}</span>}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>

        <ReportWordFields idPrefix="ai-dr" only={['workCompleted', 'pendingWork']} values={text} inputClassName={textareaCls} showMinimum={attempted}
          onChange={(k, v) => { setText(t => ({ ...t, [k]: v })); setError(''); }} />

        {asksProgress && chosen.length > 0 && (
          <section className="space-y-3" aria-labelledby="ai-dr-progress" data-testid="daily-progress">
            <h3 id="ai-dr-progress" className="text-sm font-bold text-slate-900">Task progress</h3>
            <ul className="space-y-4">
              {chosen.map(t => {
                const locked = closed(t) || !!t.helping;
                const value = locked ? t.progress : progress[t.id] ?? t.progress;
                return (
                  <li key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5">
                    <span className="text-sm font-semibold text-slate-800 break-words">{t.title}</span>
                    {locked ? <span className="text-sm font-semibold text-slate-500">{value}%</span> : (
                      <label className="flex items-center gap-1.5 text-sm text-slate-600">
                        <input type="number" inputMode="numeric" min={0} max={100} aria-label={`Progress of ${t.title} in percent`} className={`${fieldCls} !w-20 !px-2 text-right tabular-nums`}
                          value={value} onFocus={e => e.target.select()} onChange={e => setTask(t.id, Number(e.target.value))} />%
                      </label>
                    )}
                    {!locked && <input type="range" min={0} max={100} step={5} aria-label={`Progress of ${t.title}`} className="col-span-2 w-full h-6 accent-blue-700" value={value}
                      onChange={e => setTask(t.id, Number(e.target.value))} />}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {tickets > 0 && <p className="text-xs text-slate-500" data-testid="report-tickets-count">{tickets} ticket update{tickets === 1 ? '' : 's'} of this day {tickets === 1 ? 'is' : 'are'} added by {tickets === 1 ? 'itself' : 'themselves'}.</p>}
        {error && <ErrorBanner message={error} />}
        {!canSubmit && <p className="text-sm text-slate-500">There is nobody to receive this report yet. Ask the Super Admin to assign your Team Lead.</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onCancel && <button type="button" className={ghostBtn} disabled={saving} onClick={onCancel}>Cancel</button>}
          <button type="submit" className={primaryBtn} disabled={saving || !canSubmit || !!existingId || options.loading || !options.data || !reportWordsWithinLimits(text)} data-testid="daily-submit">{saving ? 'Submitting…' : 'Submit Report'}</button>
        </div>
      </Card>
    </form>
  );
};
