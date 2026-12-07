import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardList, Eye, GraduationCap, History, Mail, RefreshCw, X } from 'lucide-react';
import {
  EMAIL_STATUS_LABEL, INTERNSHIP_STATUS_LABEL, REVIEW_STATUS_LABEL, internshipDuration, suggestDueDate,
  type InternEmailStatus, type InternshipDetail, type InternshipList, type InternshipRow, type InternshipStatus, type InternReviewStatus
} from '../../../../shared/internships';
import { internshipsApi, type InternshipFilter } from '../../../lib/api/internships';
import { confirmAction, toast } from '../../../lib/feedback/feedbackStore';
import { btn, ErrorBanner, inputCls, selectCls, Spinner } from '../../team-member/pipeline/shared';
import { HrPageHeader } from '../hrUi';
import { fmtDate, fmtDateTime, StatCard } from '../reviews/reviewUi';
import { EmployeeReviews } from '../reviews/EmployeeReviews';
import { useAuth } from '../../../context/AuthContext';
import { useInternManagerAccess } from '../../../lib/internManagerAccess';
import { userMessage } from '../../../lib/feedback/errors';

const errText = (e: unknown, f: string) => userMessage(e, f);
export const INTERN_CHANGED_EVENT = 'crm:intern-changed';
const changed = () => window.dispatchEvent(new Event(INTERN_CHANGED_EVENT));

const STATUS_TONE: Record<InternshipStatus, string> = {
  NOT_SET: 'bg-slate-100 text-slate-600 ring-slate-200', UPCOMING: 'bg-sky-50 text-sky-700 ring-sky-200', ONGOING: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  DUE: 'bg-amber-50 text-amber-800 ring-amber-200', OVERDUE: 'bg-rose-50 text-rose-700 ring-rose-200', COMPLETED: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  WITHDRAWN: 'bg-slate-100 text-slate-500 ring-slate-200'
};
const Pill: React.FC<{ tone: string; children: React.ReactNode; testId?: string }> = ({ tone, children, testId }) => (
  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 whitespace-nowrap ${tone}`} data-testid={testId}>{children}</span>
);
const REVIEW_TONE: Record<InternReviewStatus, string> = {
  PENDING: 'bg-slate-100 text-slate-600 ring-slate-200', REVIEWED: 'bg-indigo-50 text-indigo-700 ring-indigo-200', COMPLETED: 'bg-emerald-50 text-emerald-700 ring-emerald-200'
};
const STATUS_CARDS: InternshipStatus[] = ['NOT_SET', 'UPCOMING', 'ONGOING', 'DUE', 'OVERDUE', 'COMPLETED'];
const HISTORY_LABEL: Record<string, string> = {
  MARKED_INTERN: 'Marked as Intern', MARKED_EMPLOYEE: 'Changed to Employee', DATES_SET: 'Dates set', EXTENDED: 'Extended', REVIEWED: 'Review saved', COMPLETED: 'Completed',
  CONFIRMED: 'Completion confirmed', EMAIL_RETRIED: 'Failed e-mail sent again'
};
const EMAIL_TONE: Record<InternEmailStatus, string> = {
  NONE: 'bg-slate-100 text-slate-500 ring-slate-200', PENDING: 'bg-amber-50 text-amber-800 ring-amber-200', SENT: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  FAILED: 'bg-rose-50 text-rose-700 ring-rose-200', PREPARED: 'bg-slate-100 text-slate-600 ring-slate-200'
};
const EMAIL_LABEL: Record<string, string> = {
  INTERNSHIP_ASSIGNED: 'Dates assigned', INTERNSHIP_DUE_SOON: 'Completion confirmation', INTERNSHIP_OVERDUE: 'Completion confirmation (overdue)', INTERNSHIP_EXTENDED: 'Extended', INTERNSHIP_COMPLETED: 'Completed'
};

type Mode = 'view' | 'dates' | 'review' | 'complete';

/**
 * HR > Internship Reviews for the HR members named for intern management (Payal Chinchghare; 20270320000100). The list of interns with their
 * joining and due dates, the status from the saved dates, filters, and one intern's record (dates, extension, review, completion, history and
 * e-mails). The second tab is the existing Internship Reviews (the Department Head / CEO evaluations), unchanged. The database decides everything.
 */
export const InternManagement: React.FC = () => {
  const [tab, setTab] = useState<'interns' | 'cycles'>('interns');
  return (
    <div className="space-y-4" data-testid="intern-management">
      <HrPageHeader icon={GraduationCap} title="Internship Reviews"
        subtitle="Interns, their joining and due dates, overdue tracking, reviews and completion." />
      <div role="tablist" aria-label="Internship Reviews" className="flex gap-2 border-b border-slate-200">
        {([['interns', 'Interns'], ['cycles', 'Review cycles (evaluations)']] as const).map(([id, label]) => (
          <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`px-3 py-2 text-sm font-semibold border-b-2 -mb-px ${tab === id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'interns' ? <InternList /> : <EmployeeReviews type="INTERNSHIP" />}
    </div>
  );
};

const InternList: React.FC = () => {
  const [filters, setFilters] = useState<InternshipFilter>({});
  const [data, setData] = useState<InternshipList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<{ key: string; mode: Mode } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await internshipsApi.list(filters);
      if (mine === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(errText(e, 'The interns could not be loaded.'));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [filters]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const on = () => void load();
    window.addEventListener(INTERN_CHANGED_EVENT, on);
    window.addEventListener('focus', on);
    return () => { window.removeEventListener(INTERN_CHANGED_EVENT, on); window.removeEventListener('focus', on); };
  }, [load]);

  const set = (k: keyof InternshipFilter, v: string) => setFilters(f => ({ ...f, [k]: v || undefined }));
  const [acting, setActing] = useState<string | null>(null);
  // Confirm (20270324000100): a real backend update (the database checks the completion date and records who and when); the list is reloaded
  // from the server afterwards, so the overdue status stays gone after a refresh because it is gone in the database
  const confirmRow = async (r: InternshipRow) => {
    if (acting) return;
    const late = r.daysOverdue ? ` It is ${r.daysOverdue} day${r.daysOverdue === 1 ? '' : 's'} overdue.` : '';
    const ok = await confirmAction({
      title: `Confirm that the internship of ${r.name} has been completed?`,
      description: `Joining date ${fmtDate(r.joiningDate)}, completion date ${fmtDate(r.dueDate)}.${late} The internship is recorded as Completed with your name and the time, it leaves the overdue list, and the intern and HR are informed by e-mail. The dates and the e-mail history are kept.`,
      confirmLabel: 'Confirm completion', cancelLabel: 'Cancel'
    });
    if (!ok) return;
    setActing(`confirm:${r.employeeKey}`);
    try {
      await internshipsApi.confirm(r.employeeKey);
      toast.success(`The internship of ${r.name} is confirmed as completed.`);
      changed();
      await load();
    } catch (e) {
      toast.error(errText(e, 'The internship could not be confirmed. Please try again.'));
    } finally { setActing(null); }
  };
  const retryRow = async (r: InternshipRow) => {
    if (acting) return;
    setActing(`retry:${r.employeeKey}`);
    try {
      await internshipsApi.retryEmail(r.employeeKey);
      toast.success('The failed e-mail is being sent again.');
      await load();
    } catch (e) {
      toast.error(errText(e, 'The e-mail could not be queued again. Please try again.'));
    } finally { setActing(null); }
  };
  const counts = data?.counts ?? {};
  const rows = data?.rows ?? [];

  return (
    <div className="space-y-4" data-testid="intern-list">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {STATUS_CARDS.map(s => (
          <StatCard key={s} label={INTERNSHIP_STATUS_LABEL[s]} value={counts[s] ?? 0} active={filters.internshipStatus === s}
            tone={s === 'OVERDUE' ? 'danger' : s === 'DUE' || s === 'NOT_SET' ? 'warn' : 'default'} testId={`intern-card-${s}`}
            onClick={() => set('internshipStatus', filters.internshipStatus === s ? '' : s)} />
        ))}
      </div>

      <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 rounded-2xl border border-slate-200 bg-white p-3">
        <legend className="sr-only">Filters</legend>
        <label className="text-xs font-semibold text-slate-600">Search
          <input className={`${inputCls} mt-1`} value={filters.q ?? ''} placeholder="Intern name" onChange={e => set('q', e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Department
          <select className={`${selectCls} mt-1 w-full`} value={filters.departmentId ?? ''} onChange={e => set('departmentId', e.target.value)} data-testid="intern-filter-department">
            <option value="">All Departments</option>
            {(data?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Internship status
          <select className={`${selectCls} mt-1 w-full`} value={filters.internshipStatus ?? ''} onChange={e => set('internshipStatus', e.target.value)} data-testid="intern-filter-status">
            <option value="">All (active and completed)</option>
            {(Object.keys(INTERNSHIP_STATUS_LABEL) as InternshipStatus[]).map(s => <option key={s} value={s}>{INTERNSHIP_STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Review status
          <select className={`${selectCls} mt-1 w-full`} value={filters.reviewStatus ?? ''} onChange={e => set('reviewStatus', e.target.value)} data-testid="intern-filter-review">
            <option value="">All</option>
            {(Object.keys(REVIEW_STATUS_LABEL) as InternReviewStatus[]).map(s => <option key={s} value={s}>{REVIEW_STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Joining from
          <input type="date" className={`${inputCls} mt-1`} value={filters.joiningFrom ?? ''} onChange={e => set('joiningFrom', e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Joining to
          <input type="date" className={`${inputCls} mt-1`} value={filters.joiningTo ?? ''} onChange={e => set('joiningTo', e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Due from
          <input type="date" className={`${inputCls} mt-1`} value={filters.dueFrom ?? ''} onChange={e => set('dueFrom', e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Due to
          <input type="date" className={`${inputCls} mt-1`} value={filters.dueTo ?? ''} onChange={e => set('dueTo', e.target.value)} />
        </label>
        <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
          <button type="button" className={btn.secondary} onClick={() => setFilters({})}>Clear filters</button>
          <button type="button" className={btn.secondary} onClick={() => void load()} disabled={loading}><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
        </div>
      </fieldset>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {!data && loading ? <Spinner label="Loading interns…" /> : null}
      {data && rows.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          {Object.values(filters).some(Boolean) ? 'No intern matches these filters.' : 'No interns yet. Choose Intern for a team member in Team Members (or on their profile in HR & Operations > Staff).'}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm" data-testid="intern-table">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Intern Name</th><th className="px-3 py-2">Department</th><th className="px-3 py-2">Joining Date</th>
                <th className="px-3 py-2">Completion Date</th><th className="px-3 py-2">Internship Status</th><th className="px-3 py-2">Email Status</th>
                <th className="px-3 py-2">Confirmation</th><th className="px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(r => (
                <tr key={r.employeeKey} data-testid={`intern-row-${r.employeeKey}`}
                  className={r.internshipStatus === 'OVERDUE' ? 'bg-rose-50/60 shadow-[inset_3px_0_0_0_#e11d48]' : undefined}>
                  <td className="px-3 py-2">
                    <span className="font-semibold text-slate-900">{r.name}</span>
                    {r.designation ? <span className="block text-[11px] text-slate-500">{r.designation}</span> : null}
                  </td>
                  <td className="px-3 py-2">{r.department ?? '–'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.joiningDate)}{r.cycleId && !r.datesConfirmed ? <span className="block text-[11px] text-amber-700">Not confirmed</span> : null}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.dueDate)}
                    {r.daysOverdue ? <span className="block text-[11px] text-rose-700">{r.daysOverdue} day{r.daysOverdue === 1 ? '' : 's'} overdue</span>
                      : r.daysLeft !== null && r.internshipStatus === 'ONGOING' ? <span className="block text-[11px] text-slate-500">{r.daysLeft} day{r.daysLeft === 1 ? '' : 's'} left</span> : null}
                  </td>
                  <td className="px-3 py-2">
                    <Pill tone={STATUS_TONE[r.internshipStatus]} testId="intern-status">
                      {r.internshipStatus === 'OVERDUE' ? <AlertTriangle size={11} className="mr-1" aria-hidden="true" /> : null}{INTERNSHIP_STATUS_LABEL[r.internshipStatus]}
                    </Pill>
                    <span className="mt-1 block"><Pill tone={REVIEW_TONE[r.reviewStatus]}>Review: {REVIEW_STATUS_LABEL[r.reviewStatus]}</Pill></span>
                  </td>
                  <td className="px-3 py-2" data-testid="intern-email-status">
                    {r.emailStatus ? <Pill tone={EMAIL_TONE[r.emailStatus]}><Mail size={11} className="mr-1" aria-hidden="true" />{EMAIL_STATUS_LABEL[r.emailStatus]}</Pill> : '–'}
                    {r.emailSentAt ? <span className="block text-[11px] text-slate-500">Last sent {fmtDateTime(r.emailSentAt)}</span> : null}
                    {r.emailStatus === 'FAILED' ? (
                      <button type="button" className={`${btn.secondary} mt-1`} disabled={!!acting} onClick={() => void retryRow(r)} aria-label={`Send the failed e-mail to ${r.name} again`}>
                        <RefreshCw size={12} aria-hidden="true" /> {acting === `retry:${r.employeeKey}` ? 'Sending…' : 'Retry'}
                      </button>
                    ) : null}
                  </td>
                  <td className="px-3 py-2" data-testid="intern-confirmation">
                    {r.internshipStatus === 'COMPLETED' ? (
                      <span className="text-[11px] text-emerald-700">
                        <CheckCircle2 size={12} className="inline mr-1" aria-hidden="true" />Confirmed {fmtDate(r.confirmedAt ?? r.completedOn)}{r.confirmedBy ? ` by ${r.confirmedBy}` : ''}
                      </span>
                    ) : r.canConfirm ? (
                      <button type="button" className={btn.green} disabled={!!acting} onClick={() => void confirmRow(r)} data-testid="intern-confirm"
                        aria-label={`Confirm that the internship of ${r.name} is completed`}>
                        <CheckCircle2 size={13} aria-hidden="true" /> {acting === `confirm:${r.employeeKey}` ? 'Confirming…' : 'Confirm'}
                      </button>
                    ) : r.employmentType === 'INTERN' && r.dueDate && r.datesConfirmed ? (
                      <span className="text-[11px] text-slate-500">From {fmtDate(r.dueDate)}</span>
                    ) : <span className="text-[11px] text-slate-400">{r.employmentType === 'INTERN' ? 'Set the dates first' : '–'}</span>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {r.internshipStatus === 'COMPLETED' || r.internshipStatus === 'WITHDRAWN'
                        ? <button type="button" className={btn.secondary} onClick={() => setOpen({ key: r.employeeKey, mode: 'view' })} aria-label={`View the internship history of ${r.name}`}><History size={13} aria-hidden="true" /> View History</button>
                        : <button type="button" className={btn.secondary} onClick={() => setOpen({ key: r.employeeKey, mode: 'view' })} aria-label={`View ${r.name}`}><Eye size={13} aria-hidden="true" /> View</button>}
                      {r.employmentType === 'INTERN' && r.internshipStatus !== 'COMPLETED' ? (
                        <>
                          <button type="button" className={btn.secondary} onClick={() => setOpen({ key: r.employeeKey, mode: 'dates' })} aria-label={`Edit the dates of ${r.name}`}><CalendarClock size={13} aria-hidden="true" /> Edit Dates</button>
                          {r.cycleId ? <button type="button" className={btn.secondary} onClick={() => setOpen({ key: r.employeeKey, mode: 'review' })} aria-label={`Review ${r.name}`}><ClipboardList size={13} aria-hidden="true" /> Review</button> : null}
                          {r.datesConfirmed && r.internshipStatus === 'ONGOING' ? <button type="button" className={btn.secondary} onClick={() => setOpen({ key: r.employeeKey, mode: 'complete' })} aria-label={`Complete the internship of ${r.name} early`}><CheckCircle2 size={13} aria-hidden="true" /> Complete early</button> : null}
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {open ? <InternPanel employeeKey={open.key} mode={open.mode} onClose={() => setOpen(null)} onChanged={() => { changed(); void load(); }} /> : null}
    </div>
  );
};

/** One intern's record: details, dates (3 months suggested, a hand-set due date kept), extension, review, completion, history and e-mails. */
const InternPanel: React.FC<{ employeeKey: string; mode: Mode; onClose: () => void; onChanged: () => void }> = ({ employeeKey, mode, onClose, onChanged }) => {
  const [d, setD] = useState<InternshipDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [joining, setJoining] = useState('');
  const [due, setDue] = useState('');
  const [dueTouched, setDueTouched] = useState(false);
  const [extendTo, setExtendTo] = useState('');
  const [extendReason, setExtendReason] = useState('');
  const [reviewStatus, setReviewStatus] = useState<'PENDING' | 'REVIEWED'>('PENDING');
  const [notes, setNotes] = useState('');
  const dialog = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const x = await internshipsApi.detail(employeeKey);
      setD(x);
      setError('');
      setJoining(x.joiningDate ?? '');
      setDue(x.dueDate ?? (x.joiningDate ? suggestDueDate(x.joiningDate, x.defaultMonths) : ''));
      setDueTouched(x.dueDateManual);
      setReviewStatus(x.reviewStatus === 'REVIEWED' ? 'REVIEWED' : 'PENDING');
      setNotes(x.reviewNotes ?? '');
    } catch (e) { setError(errText(e, 'The intern could not be loaded.')); }
  }, [employeeKey]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    dialog.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);
  useEffect(() => {
    if (!d) return;
    document.getElementById(`intern-section-${mode}`)?.scrollIntoView?.({ block: 'start' });
  }, [d, mode]);

  const run = async (label: string, fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(label);
    setFormError('');
    try {
      await fn();
      toast.success(done);
      onChanged();
      await load();
    } catch (e) {
      setFormError(errText(e, 'That could not be saved. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const months = d?.defaultMonths ?? 3;
  const onJoining = (v: string) => {
    setJoining(v);
    // the suggested due date follows the joining date until HR sets the due date by hand
    if (!dueTouched && v) setDue(suggestDueDate(v, months));
  };
  const active = !!d && d.employmentType === 'INTERN' && (d.cycleStatus === null || d.cycleStatus === 'PENDING' || d.cycleStatus === 'ON_HOLD');
  // an internship under way: a later due date is an extension, so a reason is asked
  const started = !!d && d.datesConfirmed && d.internshipStatus !== 'UPCOMING' && d.internshipStatus !== 'NOT_SET';
  const dueBeforeJoining = !!joining && !!due && due < joining;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex justify-end" onClick={() => { if (!busy) onClose(); }}>
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="intern-panel-title" data-testid="intern-panel"
        className="h-full w-full max-w-xl overflow-y-auto bg-white shadow-2xl outline-none" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <div className="min-w-0">
            <h2 id="intern-panel-title" className="text-base font-bold text-slate-900 truncate">{d?.name ?? 'Intern'}</h2>
            <p className="text-xs text-slate-500">{d ? `${d.department ?? 'No department'}${d.designation ? ` · ${d.designation}` : ''}` : ''}</p>
          </div>
          <button type="button" className={btn.secondary} onClick={onClose} disabled={!!busy} aria-label="Close"><X size={14} aria-hidden="true" /></button>
        </div>
        <div className="space-y-5 p-5">
          {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
          {!d && !error ? <Spinner label="Loading…" /> : null}
          {formError ? <div data-testid="intern-form-error"><ErrorBanner message={formError} /></div> : null}
          {d ? (
            <>
              <section id="intern-section-view" aria-label="Internship">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <div><dt className="text-[11px] font-semibold text-slate-500">Internship status</dt><dd><Pill tone={STATUS_TONE[d.internshipStatus]} testId="panel-status">{INTERNSHIP_STATUS_LABEL[d.internshipStatus]}</Pill></dd></div>
                  <div><dt className="text-[11px] font-semibold text-slate-500">Review status</dt><dd><Pill tone={REVIEW_TONE[d.reviewStatus]}>{REVIEW_STATUS_LABEL[d.reviewStatus]}</Pill></dd></div>
                  <div><dt className="text-[11px] font-semibold text-slate-500">Joining date</dt><dd>{fmtDate(d.joiningDate)}{d.cycleId && !d.datesConfirmed ? ' (not confirmed)' : ''}</dd></div>
                  <div><dt className="text-[11px] font-semibold text-slate-500">Completion date</dt><dd>{fmtDate(d.dueDate)}{d.originalDueDate && d.originalDueDate !== d.dueDate ? ` (originally ${fmtDate(d.originalDueDate)})` : ''}</dd></div>
                  <div><dt className="text-[11px] font-semibold text-slate-500">Duration</dt><dd>{internshipDuration(d.joiningDate, d.dueDate)}</dd></div>
                  <div><dt className="text-[11px] font-semibold text-slate-500">Employment type</dt><dd>{d.employmentType === 'INTERN' ? 'Intern' : 'Employee'}</dd></div>
                  {d.completedOn ? <div><dt className="text-[11px] font-semibold text-slate-500">Completed on</dt><dd>{fmtDate(d.completedOn)}</dd></div> : null}
                  {d.confirmedAt ? <div><dt className="text-[11px] font-semibold text-slate-500">Confirmed</dt><dd>{fmtDateTime(d.confirmedAt)}{d.confirmedBy ? ` by ${d.confirmedBy}` : ''}</dd></div> : null}
                  {d.internshipStatus === 'COMPLETED' && d.overdueDaysAtCompletion ? <div><dt className="text-[11px] font-semibold text-slate-500">Was overdue</dt><dd>{d.overdueDaysAtCompletion} day{d.overdueDaysAtCompletion === 1 ? '' : 's'} when confirmed</dd></div> : null}
                  {d.emailStatus ? <div><dt className="text-[11px] font-semibold text-slate-500">E-mail status</dt><dd><Pill tone={EMAIL_TONE[d.emailStatus]}>{EMAIL_STATUS_LABEL[d.emailStatus]}</Pill>{d.emailSentAt ? <span className="block text-[11px] text-slate-500">Last sent {fmtDateTime(d.emailSentAt)}</span> : null}</dd></div> : null}
                  {d.daysOverdue ? <div><dt className="text-[11px] font-semibold text-slate-500">Overdue</dt><dd className="text-rose-700 font-semibold">{d.daysOverdue} day{d.daysOverdue === 1 ? '' : 's'}</dd></div> : null}
                </dl>
                {d.employmentType !== 'INTERN' ? <p className="mt-2 text-xs text-slate-500">This person is an Employee now. The internship record is kept for the history.</p> : null}
              </section>

              {active ? (
                <section id="intern-section-dates" aria-labelledby="intern-dates-h" className="rounded-xl border border-slate-200 p-3 space-y-3">
                  <h3 id="intern-dates-h" className="text-sm font-bold text-slate-900">Joining date and due date</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-slate-700">Joining date
                      <input type="date" className={`${inputCls} mt-1`} value={joining} onChange={e => onJoining(e.target.value)} disabled={!!busy} data-testid="intern-joining" />
                    </label>
                    <label className="text-xs font-semibold text-slate-700">Due date
                      <input type="date" className={`${inputCls} mt-1`} value={due} min={joining || undefined} disabled={!!busy} data-testid="intern-due"
                        aria-invalid={dueBeforeJoining} onChange={e => { setDue(e.target.value); setDueTouched(true); }} />
                    </label>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Suggested: {months} months from the joining date{joining ? ` (${fmtDate(suggestDueDate(joining, months))})` : ''}. You can choose any later date to shorten or lengthen the internship.
                    {dueTouched && joining && due !== suggestDueDate(joining, months) ? <> <button type="button" className="underline text-indigo-700" onClick={() => { setDue(suggestDueDate(joining, months)); setDueTouched(false); }}>Use the suggested date</button></> : null}
                  </p>
                  {dueBeforeJoining ? <p role="alert" className="text-xs text-rose-700">The due date cannot be earlier than the joining date.</p> : null}
                  {started && due > (d.dueDate ?? '') && joining === d.joiningDate ? (
                    <label className="block text-xs font-semibold text-slate-700">Reason for the extension
                      <input className={`${inputCls} mt-1`} value={extendReason} maxLength={1000} onChange={e => setExtendReason(e.target.value)} placeholder="Why the internship is extended" />
                    </label>
                  ) : null}
                  <div className="flex justify-end">
                    <button type="button" className={btn.primary} disabled={!!busy || !joining || !due || dueBeforeJoining} data-testid="intern-save-dates"
                      onClick={() => void run('dates', () => internshipsApi.setDates(employeeKey, joining, due, extendReason.trim() || undefined),
                        'Internship dates saved.')}>
                      {busy === 'dates' ? 'Saving…' : 'Save dates'}
                    </button>
                  </div>
                </section>
              ) : null}

              {active && d.datesConfirmed && d.dueDate ? (
                <section aria-labelledby="intern-extend-h" className="rounded-xl border border-slate-200 p-3 space-y-3">
                  <h3 id="intern-extend-h" className="text-sm font-bold text-slate-900">Extend the internship</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-slate-700">New due date
                      <input type="date" className={`${inputCls} mt-1`} value={extendTo} min={d.dueDate} onChange={e => setExtendTo(e.target.value)} disabled={!!busy} data-testid="intern-extend-date" />
                    </label>
                    <label className="text-xs font-semibold text-slate-700">Reason
                      <input className={`${inputCls} mt-1`} value={extendReason} maxLength={1000} onChange={e => setExtendReason(e.target.value)} disabled={!!busy} data-testid="intern-extend-reason" />
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <button type="button" className={btn.secondary} data-testid="intern-extend"
                      disabled={!!busy || !extendTo || extendTo <= d.dueDate || extendReason.trim().length < 3}
                      onClick={() => void run('extend', () => internshipsApi.extend(employeeKey, extendTo, extendReason.trim()), 'Internship extended.')}>
                      {busy === 'extend' ? 'Extending…' : 'Extend'}
                    </button>
                  </div>
                </section>
              ) : null}

              {d.cycleId && d.internshipStatus !== 'WITHDRAWN' ? (
                <section id="intern-section-review" aria-labelledby="intern-review-h" className="rounded-xl border border-slate-200 p-3 space-y-3">
                  <h3 id="intern-review-h" className="text-sm font-bold text-slate-900">Review</h3>
                  <label className="block text-xs font-semibold text-slate-700">Review status
                    <select className={`${selectCls} mt-1 w-full`} value={d.reviewStatus === 'COMPLETED' ? 'COMPLETED' : reviewStatus} disabled={!!busy || d.reviewStatus === 'COMPLETED'}
                      onChange={e => setReviewStatus(e.target.value as 'PENDING' | 'REVIEWED')} data-testid="intern-review-status">
                      <option value="PENDING">Pending</option><option value="REVIEWED">Reviewed</option>
                      {d.reviewStatus === 'COMPLETED' ? <option value="COMPLETED">Completed</option> : null}
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">Review notes
                    <textarea className={`${inputCls} mt-1`} rows={4} maxLength={4000} value={notes} onChange={e => setNotes(e.target.value)} disabled={!!busy} data-testid="intern-review-notes" />
                  </label>
                  <div className="flex justify-end">
                    <button type="button" className={btn.secondary} disabled={!!busy} data-testid="intern-save-review"
                      onClick={() => void run('review', () => internshipsApi.review(employeeKey, reviewStatus, notes.trim()), 'Review saved.')}>
                      {busy === 'review' ? 'Saving…' : 'Save review'}
                    </button>
                  </div>
                </section>
              ) : null}

              {active && d.datesConfirmed && d.internshipStatus !== 'UPCOMING' ? (
                <section id="intern-section-complete" aria-labelledby="intern-complete-h" className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
                  <h3 id="intern-complete-h" className="text-sm font-bold text-slate-900">{d.canConfirm ? 'Confirm the completion' : 'Complete the internship early'}</h3>
                  <p className="text-xs text-slate-600">
                    {d.canConfirm
                      ? 'The completion date has been reached. Confirming records the internship as Completed with your name and the time, removes the overdue status and stops the reminders.'
                      : `The completion date is ${fmtDate(d.dueDate)}. Only end the internship before then if it really finished early.`} The team member's account is not changed.
                  </p>
                  <div className="flex justify-end">
                    {d.canConfirm ? (
                      <button type="button" className={btn.green} disabled={!!busy} data-testid="intern-confirm-panel"
                        onClick={async () => {
                          const ok = await confirmAction({ title: `Confirm that the internship of ${d.name} has been completed?`,
                            description: 'The intern and HR are informed by e-mail. The dates and the e-mail history are kept.', confirmLabel: 'Confirm completion', cancelLabel: 'Cancel' });
                          if (ok) void run('complete', () => internshipsApi.confirm(employeeKey, notes.trim() || undefined), 'Internship confirmed as completed.');
                        }}>
                        {busy === 'complete' ? 'Confirming…' : 'Confirm'}
                      </button>
                    ) : (
                      <button type="button" className={btn.secondary} disabled={!!busy} data-testid="intern-complete"
                        onClick={async () => {
                          const ok = await confirmAction({ title: `Complete the internship of ${d.name} early?`, description: `It is due on ${fmtDate(d.dueDate)}. The intern and HR are informed by e-mail.`,
                            confirmLabel: 'Complete early', cancelLabel: 'Cancel' });
                          if (ok) void run('complete', () => internshipsApi.complete(employeeKey, notes.trim() || undefined), 'Internship marked completed.');
                        }}>
                        {busy === 'complete' ? 'Saving…' : 'Complete early'}
                      </button>
                    )}
                  </div>
                </section>
              ) : null}

              <section aria-labelledby="intern-history-h">
                <h3 id="intern-history-h" className="text-sm font-bold text-slate-900 mb-2">History</h3>
                {d.history.length === 0 ? <p className="text-xs text-slate-500">Nothing yet.</p> : (
                  <ol className="space-y-1.5 text-xs" data-testid="intern-history">
                    {d.history.map((h, i) => (
                      <li key={i} className="rounded-lg bg-slate-50 px-2 py-1.5">
                        <span className="font-semibold text-slate-800">{HISTORY_LABEL[h.action] ?? h.action}</span>
                        <span className="text-slate-500"> · {fmtDateTime(h.at)}{h.by ? ` · ${h.by}` : ''}</span>
                        {h.action === 'DATES_SET' ? <span className="block text-slate-600">{fmtDate(h.details.joiningDate as string)} to {fmtDate(h.details.dueDate as string)}</span> : null}
                        {h.action === 'EXTENDED' ? <span className="block text-slate-600">{fmtDate(h.details.oldDueDate as string)} → {fmtDate(h.details.newDueDate as string)}{h.details.reason ? ` · ${String(h.details.reason)}` : ''}</span> : null}
                        {h.action === 'CONFIRMED' ? <span className="block text-slate-600">Completion date {fmtDate(h.details.completionDate as string)}{Number(h.details.daysOverdue) > 0 ? ` · was ${String(h.details.daysOverdue)} day${Number(h.details.daysOverdue) === 1 ? '' : 's'} overdue` : ''}</span> : null}
                        {h.action === 'REVIEWED' && h.details.notes ? <span className="block text-slate-600 whitespace-pre-wrap">{String(h.details.notes)}</span> : null}
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              <section aria-labelledby="intern-emails-h">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 id="intern-emails-h" className="text-sm font-bold text-slate-900">E-mails</h3>
                  {d.emails.some(m => m.status === 'FAILED') && d.employmentType === 'INTERN' ? (
                    <button type="button" className={btn.secondary} disabled={!!busy} data-testid="intern-retry-email"
                      onClick={() => void run('retry', () => internshipsApi.retryEmail(employeeKey), 'The failed e-mail is being sent again.')}>
                      <RefreshCw size={12} aria-hidden="true" /> {busy === 'retry' ? 'Sending…' : 'Retry failed e-mail'}
                    </button>
                  ) : null}
                </div>
                {d.emails.length === 0 ? <p className="text-xs text-slate-500">No internship e-mail yet.</p> : (
                  <ul className="space-y-1 text-xs" data-testid="intern-emails">
                    {d.emails.map((m, i) => (
                      <li key={i} className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5">
                        <span><b>{EMAIL_LABEL[m.kind] ?? m.kind}</b> to {m.to ?? '–'}</span>
                        <span className={m.status === 'SENT' ? 'text-emerald-700' : m.status === 'FAILED' ? 'text-rose-700' : 'text-slate-500'}>
                          {m.status === 'SENT' ? `Sent ${fmtDateTime(m.sentAt)}` : m.status === 'DRY_RUN' ? 'Prepared (sending is off)' : m.status === 'SKIPPED' ? 'Not needed' : m.status === 'FAILED' ? 'Failed' : 'Waiting to send'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};

/** HR > Internship Reviews: the intern management page for the HR members named for it, the existing review list (unchanged) for everybody else. */
export const InternshipReviewsRoute: React.FC = () => {
  const { user } = useAuth();
  const allowed = useInternManagerAccess(user?.id, true);
  if (allowed === null) return <Spinner label="Loading…" />;
  return allowed ? <InternManagement /> : <EmployeeReviews type="INTERNSHIP" />;
};

export type { InternshipRow };
