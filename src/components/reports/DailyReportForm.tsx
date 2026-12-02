import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Save, Send } from 'lucide-react';
import { type ReportKind } from '../../../shared/reportFields';
import type { ReportTaskOption, WorkReportDetail } from '../../../shared/contracts';
import { reportSaveSchema, reportSubmitProblems } from '../../../shared/validation';
import { ReportWordFields, reportWordsWithinLimits, type ReportWordValues } from '../common/ReportWordFields';
import { ApiError } from '../../lib/api/client';
import { workReportsApi, type WorkReportForm } from '../../lib/api/workReports';
import { btn, Card, ErrorBanner, Field, inputCls } from '../team-member/pipeline/shared';
import { notifyReportsChanged } from './reportEvents';
import { AssignedTasksPanel, type DailyTaskCard } from './AssignedTasksPanel';
import { notifyWorkTasksChanged } from '../../lib/workTasks';
import type { DailyTaskProgressInput } from '../../../shared/validation';
import { dateLabel, isoOf, todayIso } from './reportUi';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const dayOf = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return isoOf(d); };

type MemberRoute = 'TEAM_LEAD' | 'TEAM_LEADS' | 'DEPARTMENT_HEAD' | null | undefined;
const WHO: Record<ReportKind, (names: string, route?: MemberRoute) => React.ReactNode> = {
  // (20270326000100) a member without a direct Team Lead: any Team Lead of the team, or with none the Department Head, approves it
  MEMBER: (n, route) => (!n ? 'Nobody can approve your report yet (your team has no Team Lead and no Department Head); you can save drafts, but submitting needs one.'
    : route === 'TEAM_LEADS' ? <>It goes to your team's Team Leads <b>{n}</b>: the first to review it approves it, then your Department Head.</>
    : route === 'DEPARTMENT_HEAD' ? <>Your team has no Team Lead, so your Department Head <b>{n}</b> approves it.</>
    : <>Your Team Lead <b>{n}</b> approves it first, then your Department Head.</>),
  TEAM_LEAD: n => (n ? <>It goes straight to your Department Head <b>{n}</b>. You cannot approve your own report.</> : 'No Department Head is set for your department yet; you can save drafts, but submitting needs one.'),
  DEPARTMENT_HEAD: n => (n ? <>It is kept in the department's reporting history and goes to the CEO <b>{n}</b>.</> : 'No CEO manages your department yet; you can save drafts, but submitting needs one.')
};

const NO_REVIEWER: Record<ReportKind, string> = {
  MEMBER: 'Your team has no Team Lead and no Department Head to approve reports yet, so the report cannot be submitted. Ask HR or the Super Admin to set one, then submit again. You can save it as a draft meanwhile.',
  TEAM_LEAD: 'No Department Head is set for your department yet, so the report cannot be submitted. Ask the Super Admin or HR. You can save it as a draft meanwhile.',
  DEPARTMENT_HEAD: 'No CEO manages your department yet, so the report cannot be submitted. Ask the Managing Director. You can save it as a draft meanwhile.'
};
const TASK_STATUS_LABEL: Record<string, string> = { ASSIGNED: 'Assigned', IN_PROGRESS: 'In Progress', BLOCKED: 'On Hold', COMPLETED: 'Completed', NOT_COMPLETED: 'Not completed' };
const Spinner2: React.FC = () => <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-white/60 border-t-transparent animate-spin" aria-hidden="true" />;

/**
 * THE standard daily report form, the same for every level (Team Member, Team Lead, Department Head): a title, the report date, the tasks
 * assigned to the author, the ones they completed and (20270312000100) the three fields of every department's Daily Report (Work Completed,
 * required, 10 to 150 words; Work Pending, 150 (20270319000100); Additional Note, 50 — ReportWordFields). The tasks are the author's own records
 * (work_reports_my_tasks), the completed ones are only those the task records really show as completed, and the database checks both lists
 * again on save and on submit. "Save as draft" keeps the report private; "Submit report" sends it to the next reviewer.
 *
 * (20270319000100) Submit used to fail for good once a draft existed for the date (a saved draft, or one left by a refused submission): the form
 * always created a new report and the database refused a second one. Now the form opens the person's own draft for the date, the database
 * continues that draft when a new report is saved for the same date, and a submission without a reviewer is stopped before anything is saved.
 */
export const DailyReportForm: React.FC<{
  kind: ReportKind;
  reportsTo: string[];
  memberRoute?: MemberRoute;
  initial?: WorkReportDetail | null;
  onDone: (r: WorkReportDetail, submitted: boolean) => void;
  onCancel?: () => void;
}> = ({ kind, reportsTo, memberRoute, initial, onDone, onCancel }) => {
  const uid = useId();
  const [title, setTitle] = useState(initial?.title ?? `Daily report - ${dateLabel(todayIso())}`);
  const [text, setText] = useState<ReportWordValues>({
    workCompleted: initial?.content?.workCompleted ?? '', pendingWork: initial?.content?.pendingWork ?? '', remarks: initial?.content?.remarks ?? ''
  });
  const [attempted, setAttempted] = useState(false);
  const [reportDate, setReportDate] = useState(initial?.reportDate ?? todayIso());
  const [tasks, setTasks] = useState<ReportTaskOption[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [assigned, setAssigned] = useState<Set<string>>(() => new Set((initial?.content?.assignedTasks ?? []).map(t => t.id)));
  // until the member changes a tick, the lists follow the report date (open tasks and the ones completed that day)
  const [touched, setTouched] = useState(!!initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'' | 'draft' | 'submit'>('');
  const [savedId, setSavedId] = useState<string | null>(initial?.id ?? null);
  // one save at a time, even for two clicks before the button is re-rendered as disabled
  const running = useRef(false);
  // (20270326000100) once the database confirmed the submission, a late extra click does nothing (no second submission, no "already submitted" error)
  const [submitted, setSubmitted] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const textRef = useRef(text);
  textRef.current = text;

  // (20270319000100) the person's own draft for this date (saved earlier, or left by a submission that was refused) is opened, so the report goes on
  // from it instead of being refused as a second report for the same date; only while nothing was typed in this form
  useEffect(() => {
    if (savedId || initial) return;
    let stale = false;
    workReportsApi.mine('DRAFT').then(list => {
      const draft = list.find(r => r.reportDate === reportDate);
      if (!draft || stale) return;
      return workReportsApi.get(draft.id).then(r => {
        if (stale || Object.values(textRef.current).some(v => v.trim())) return;
        setSavedId(r.id);
        setTitle(r.title);
        setText({ workCompleted: r.content?.workCompleted ?? '', pendingWork: r.content?.pendingWork ?? '', remarks: r.content?.remarks ?? '' });
        const a = (r.content?.assignedTasks ?? []).map(t => t.id);
        if (a.length) {
          setTouched(true);
          setAssigned(new Set(a));
        }
        setNote('Your saved draft for this date was opened. Finish it and submit.');
      });
    }).catch(() => { /* not needed to write a report: the database continues the draft on save anyway */ });
    return () => { stale = true; };
  }, [reportDate, savedId, initial]);

  const loadTasks = useCallback(() => {
    setLoadError('');
    workReportsApi.myTasks().then(setTasks, e => { setTasks(prev => prev ?? []); setLoadError(errText(e)); });
  }, []);
  useEffect(loadTasks, [loadTasks]);
  // the task records may have changed while this page was open (a task finished in My Tasks)
  useEffect(() => {
    window.addEventListener('focus', loadTasks);
    return () => window.removeEventListener('focus', loadTasks);
  }, [loadTasks]);

  // the options: the member's task records, plus the tasks a saved report already holds that the list no longer shows
  const options = useMemo(() => {
    const map = new Map<string, ReportTaskOption>();
    for (const t of tasks ?? []) map.set(t.id, t);
    for (const t of initial?.content?.assignedTasks ?? []) {
      if (!map.has(t.id)) map.set(t.id, { id: t.id, title: t.title, status: t.status, priority: t.priority ?? 'MEDIUM', dueDate: t.dueDate ?? null, progress: 0, completedAt: null, assignedAt: '' });
    }
    return [...map.values()];
  }, [tasks, initial]);

  useEffect(() => {
    if (touched || !tasks) return;
    const a = new Set<string>();
    for (const t of tasks) {
      if (t.status !== 'COMPLETED' || dayOf(t.completedAt) === reportDate) a.add(t.id);
    }
    setAssigned(a);
  }, [tasks, reportDate, touched]);

  const toggleAssigned = (id: string) => {
    setTouched(true);
    setAssigned(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };
  // (20270326000100) the completed tasks are the included ones the task records show as completed (the database checks the same), so finishing a
  // task with Update Progress here is enough: there is no second list to tick
  const completed = useMemo(() => new Set(options.filter(t => assigned.has(t.id) && t.status === 'COMPLETED').map(t => t.id)), [options, assigned]);

  // (20270326000100) Update Progress on a task, from this page: the task's own record (the API's submit_work_update), then the list is read again.
  // The report's fields are separate state, so nothing typed is lost; the report and the task update are independent.
  const saveProgress = useCallback(async (taskId: string, i: DailyTaskProgressInput) => {
    await workReportsApi.taskProgress(taskId, i);
    notifyWorkTasksChanged();
    const fresh = await workReportsApi.myTasks().catch(() => null);
    if (fresh) setTasks(fresh);
  }, []);
  // the cards: open tasks, tasks completed on the report date, and the ones a saved report already holds
  const cards = useMemo((): DailyTaskCard[] | null => (tasks === null ? null : options
    .filter(t => t.status !== 'COMPLETED' || dayOf(t.completedAt) === reportDate || assigned.has(t.id))
    .map(t => ({
      id: t.id, title: t.title, context: t.customer ? { label: 'Customer', value: t.customer } : null, assignedBy: t.assignedBy ?? null,
      assignedAt: t.assignedAt || null, dueDate: t.dueDate, status: t.status, statusLabel: TASK_STATUS_LABEL[t.status] ?? t.status, progress: t.progress,
      canUpdate: t.canUpdate ?? t.status !== 'COMPLETED', lastUpdateNote: t.lastUpdateNote ?? null
    }))), [tasks, options, reportDate, assigned]);

  const body = useMemo((): WorkReportForm => ({
    title: title.trim(),
    reportDate,
    periodType: 'DAILY',
    periodStart: reportDate,
    periodEnd: reportDate,
    content: {
      assignedTasks: [...assigned], completedTasks: [...completed],
      ...(text.workCompleted.trim() ? { workCompleted: text.workCompleted.trim() } : {}),
      ...(text.pendingWork.trim() ? { pendingWork: text.pendingWork.trim() } : {}),
      ...(text.remarks.trim() ? { remarks: text.remarks.trim() } : {})
    } as unknown as WorkReportForm['content']
  }), [title, reportDate, assigned, completed, text]);

  const validate = (submit: boolean): boolean => {
    const e: Record<string, string> = {};
    const parsed = reportSaveSchema.safeParse(body);
    if (!parsed.success) for (const i of parsed.error.issues) e[String(i.path[i.path[0] === 'content' ? 1 : 0])] ??= i.message;
    // Work Completed's minimum is for submission only: a draft may be short
    if (submit) for (const [k, m] of Object.entries(reportSubmitProblems(body.content as { workCompleted?: string; pendingWork?: string; remarks?: string }))) e[k] ??= m;
    if (reportDate > todayIso()) e.reportDate = 'The report date cannot be in the future.';
    if (reportDate < daysAgo(60)) e.reportDate = 'Choose a date within the last 60 days.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const showProblem = (m: string) => {
    setProblem(m);
    // the message sits next to the buttons; on a long form or a phone, bring it into view
    requestAnimationFrame(() => actionsRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }));
  };

  const run = async (submit: boolean) => {
    if (running.current || submitted) return;
    setProblem('');
    setNote('');
    if (submit) setAttempted(true);
    if (!validate(submit)) { if (submit) showProblem('Check the highlighted fields, then submit again.'); return; }
    // (20270319000100) no reviewer: nothing is saved or sent (the database refuses it too); a draft can still be saved
    if (submit && reportsTo.length === 0) { showProblem(NO_REVIEWER[kind]); return; }
    running.current = true;
    setBusy(submit ? 'submit' : 'draft');
    try {
      let saved = savedId ? await workReportsApi.update(savedId, body) : await workReportsApi.create(body);
      setSavedId(saved.id);
      if (submit) saved = await workReportsApi.submit(saved.id);
      notifyReportsChanged();
      if (submit) { setSubmitted(true); onDone(saved, true); }
      else { setNote('Draft saved. Only you can see it until you submit.'); onDone(saved, false); }
    } catch (e) {
      // what was typed stays in the form
      showProblem(errText(e));
    } finally {
      running.current = false;
      setBusy('');
    }
  };

  const sentBack = initial?.status === 'REVISION_REQUIRED';
  return (
    <Card className="p-5">
      <form onSubmit={e => { e.preventDefault(); void run(true); }} noValidate className="space-y-4" aria-label="Submit report">
        <div>
          <h2 className="text-base font-bold text-slate-900">{initial ? (sentBack ? 'Revise your Daily Report' : 'Edit your draft') : kind === 'MEMBER' ? 'Daily Report' : 'My Daily Report'}</h2>
          <p className="text-xs text-slate-500 mt-0.5" data-testid="report-route">{WHO[kind](reportsTo.join(', '), memberRoute)}</p>
        </div>

        {sentBack && initial?.reviewComment ? (
          <div role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <b>{initial.reviewedBy ?? 'Your reviewer'}{initial.decisionStage === 'DEPARTMENT_HEAD' ? ' (Department Head)' : initial.decisionStage === 'TEAM_LEAD' ? ' (Team Lead)' : ''} asked for a revision:</b> {initial.reviewComment}
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Report title" required htmlFor={`${uid}-title`} error={errors.title}>
              <input id={`${uid}-title`} className={inputCls} value={title} maxLength={200} onChange={e => { setTitle(e.target.value); setErrors(x => ({ ...x, title: '' })); }} aria-invalid={!!errors.title} />
            </Field>
          </div>
          <Field label="Report date" required htmlFor={`${uid}-date`} error={errors.reportDate}>
            <input id={`${uid}-date`} type="date" className={inputCls} value={reportDate} min={daysAgo(60)} max={todayIso()} onChange={e => { if (e.target.value) { setReportDate(e.target.value); setErrors(x => ({ ...x, reportDate: '' })); } }} />
          </Field>
        </div>

        {/* (20270326000100) the assigned tasks with Update Progress on the page; a report never needs a task */}
        <AssignedTasksPanel tasks={cards} error={loadError} onRetry={loadTasks} onSave={saveProgress} selected={assigned} onToggle={toggleAssigned}
          hint={cards && cards.length ? 'Ticked tasks are listed in this report; completed ones count as completed. Updating a task is optional and does not submit the report.' : undefined} />

        <ReportWordFields idPrefix={`${uid}-w`} values={text} errors={errors} disabled={!!busy} inputClassName={inputCls} showMinimum={attempted}
          heading="Your report" description="Summarise what you completed. Work Pending and the Additional Note are optional."
          onChange={(k, v) => { setText(x => ({ ...x, [k]: v })); setErrors(x => ({ ...x, [k]: '' })); }} />

        {problem ? <div data-testid="report-form-problem"><ErrorBanner message={problem} /></div> : null}
        <div ref={actionsRef} className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-end">
          {note ? <span role="status" className="text-xs text-emerald-700 sm:mr-auto">{note}</span> : null}
          {onCancel ? <button type="button" className={btn.secondary} onClick={onCancel} disabled={!!busy}>Cancel</button> : null}
          <button type="button" className={btn.secondary} onClick={() => void run(false)} disabled={!!busy}><Save className="w-3.5 h-3.5" aria-hidden="true" /> {busy === 'draft' ? 'Saving...' : 'Save as draft'}</button>
          <button type="submit" className={btn.primary} disabled={!!busy || submitted || !reportWordsWithinLimits(text)} aria-busy={busy === 'submit'} data-testid="report-submit">
            {busy === 'submit' ? <Spinner2 /> : <Send className="w-3.5 h-3.5" aria-hidden="true" />} {busy === 'submit' ? 'Submitting...' : sentBack ? 'Resubmit Daily Report' : 'Submit Daily Report'}
          </button>
        </div>
      </form>
    </Card>
  );
};
