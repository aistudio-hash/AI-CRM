import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, GraduationCap, Loader2, RefreshCw } from 'lucide-react';
import { hrReviewsApi } from '../../../lib/api/endpoints';
import type { EmployeeWithoutConfirmation, ReviewList, ReviewRow } from '../../../../shared/hrUpgrade';
import { confirmAction, toast } from '../../feedback/AppFeedback';
import { btn, ErrorBanner, inputCls, selectCls, Spinner } from '../../team-member/pipeline/shared';
import { HrPageHeader } from '../hrUi';
import { configIssueText, daysText, fmtDate, openReview, OverallStatus, ReportStatus, StatCard } from './reviewUi';
import { useLatestRequest } from '../../../lib/latestRequest';
import { ExtendCell, ExtendModal, type ExtendInput } from './ExtendProbation';

type Filters = Record<string, string | undefined>;
const errText = (e: unknown, f: string) => (e instanceof Error && e.message ? e.message : f);

/**
 * HR dashboard > Employee Confirmations / Internship Reviews (docs/hr-dashboard-upgrade.md, Phases 1 and 4). Every card filters the list; a row opens
 * the review. The database returns only what the viewer may see (HR: everything; Department HR: their department; reviewers: theirs).
 * Employee Confirmations are approved by HR only (20270321000100): no Department Head / CEO columns, and a Confirm button per row that confirms
 * the existing record in the database (Pending and Overdue alike). Since 20270420000100 every HR team member (not only the HR head) may confirm;
 * `canConfirm` below comes from the database. Internship reviews keep their three reports.
 * The Extend column (20270423000300) sits before Confirm: the same people (`canConfirm` is also the gate of Extend, and the database checks it again)
 * may extend an open probation by 15/30/60/90 days or to a chosen date; the employee is e-mailed and the record shows "Probation Extended".
 */
export const EmployeeReviews: React.FC<{ type: 'PROBATION' | 'INTERNSHIP'; initialFilters?: Filters }> = ({ type, initialFilters }) => {
  const [filters, setFilters] = useState<Filters>(initialFilters ?? {});
  const [data, setData] = useState<ReviewList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const latest = useLatestRequest();
  // the name box asks after a short pause in typing (it was one request per keystroke); the other filters apply at once
  const [employee, setEmployee] = useState(filters.employee);
  useEffect(() => {
    if (employee === filters.employee) return undefined;
    const t = setTimeout(() => setFilters(f => ({ ...f, employee })), 300);
    return () => clearTimeout(t);
  }, [employee, filters.employee]);
  const load = useCallback(async () => {
    // only the newest request may fill the list: an older answer that arrives late is dropped
    const isCurrent = latest();
    setLoading(true);
    try { const d = await hrReviewsApi.list({ ...filters, type }); if (isCurrent()) { setData(d); setError(null); } }
    catch (e) { if (isCurrent()) setError(errText(e, 'The reviews could not be loaded.')); }
    finally { if (isCurrent()) setLoading(false); }
  }, [filters, type, latest]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const on = () => void load();
    window.addEventListener('crm:hr-review-changed', on);
    return () => window.removeEventListener('crm:hr-review-changed', on);
  }, [load]);
  const toggle = (k: string, v: string) => setFilters(f => (f[k] === v ? { ...f, [k]: undefined } : { ...f, window: undefined, pendingRole: undefined, [k]: v }));
  const c = data?.cards;
  const intern = type === 'INTERNSHIP';
  // shown only when the database says so (20270321000100 run, and the viewer is an HR decision-maker); every press is checked again there
  const without = (!intern && data?.withoutRecord) || [];
  const canConfirm = !intern && data?.canConfirm === true;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [extending, setExtending] = useState<ReviewRow | null>(null);
  const extend = async (r: ReviewRow, input: ExtendInput) => {
    // a failure is thrown back to the modal, which stays open and shows the server's message
    const res = await hrReviewsApi.extend(r.id, input);
    setExtending(null);
    if (res.duplicate) toast.info(`${r.employeeName}'s probation was already extended.`);
    else toast.success(`${r.employeeName}'s probation is extended to ${fmtDate(res.dueDate)}.${res.notice ? ` ${res.notice}` : ''}`);
    window.dispatchEvent(new Event('crm:hr-review-changed'));
    await load();
  };
  const confirm = async (r: ReviewRow) => {
    if (confirming) return;
    const late = r.status === 'PENDING' && r.daysLeft < 0 ? -r.daysLeft : 0;
    const ok = await confirmAction({
      title: r.self ? 'Confirm your own employment?' : 'Are you sure you want to confirm this employee?',
      description: (r.self ? 'This is your own confirmation. It is recorded as self-confirmed and the other HR members are told by e-mail. ' : '') + 'HR\'s confirmation is final: the employee is marked Confirmed and the confirmation e-mail goes out. The joining date and the confirmation due date stay as they are.',
      details: [`${r.employeeName} (${r.employeeCode}) · ${r.department ?? 'No department'}`, `Confirmation due ${fmtDate(r.dueDate)}${late ? ` (${late} day${late === 1 ? '' : 's'} overdue)` : ''}`],
      confirmLabel: 'Confirm Employee',
      cancelLabel: 'Cancel'
    });
    if (!ok) return;
    setConfirming(r.id);
    try {
      const res = await hrReviewsApi.confirm(r.id);
      // show the saved result at once (status, Remaining, counts, filters); the reload below then replaces it with the server's own numbers
      setData(d => (d ? applyConfirmed(d, r, res, filters) : d));
      if (res.duplicate) toast.info(`${r.employeeName} was already confirmed.`);
      else toast.success(`${r.employeeName} is confirmed.${res.notice ? ` ${res.notice}` : ''}`);
      window.dispatchEvent(new Event('crm:hr-review-changed'));
      await load();
    } catch (e) {
      toast.error(errText(e, 'The employee could not be confirmed. Please try again.'));
      void load();
    } finally {
      setConfirming(null);
    }
  };

  return (
    <div className="space-y-4" data-testid={intern ? 'internship-reviews' : 'employee-confirmations'}>
      <HrPageHeader icon={intern ? GraduationCap : ClipboardCheck} title={intern ? 'Internship Reviews' : 'Employee Confirmations'}
        subtitle={intern ? 'Three-month internship evaluations: Department Head, CEO and HR reports, then HR\'s decision.'
          : 'Probation completion: HR reviews and confirms each employee. Reminders go to HR 10 and 4 days before the confirmation date.'}
        actions={<button type="button" className={btn.secondary} onClick={() => void load()} disabled={loading}><RefreshCw className="w-3.5 h-3.5" aria-hidden />Refresh</button>} />
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {c && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2" data-testid="review-cards">
          {!intern && <StatCard label="Upcoming confirmations" value={c.upcoming} active={filters.window === 'UPCOMING'} onClick={() => toggle('window', 'UPCOMING')} />}
          {intern && <StatCard label="Upcoming internship reviews" value={c.internshipsUpcoming} active={filters.window === 'UPCOMING'} onClick={() => toggle('window', 'UPCOMING')} />}
          {!intern && <StatCard label="Due within 10 days" value={c.due10} active={filters.window === 'DUE_10'} onClick={() => toggle('window', 'DUE_10')} />}
          {!intern && <StatCard label="Due within 4 days" value={c.due4} tone="warn" active={filters.window === 'DUE_4'} onClick={() => toggle('window', 'DUE_4')} />}
          {intern && <StatCard label="Pending Department Head reviews" value={c.pendingDh} active={filters.pendingRole === 'DH'} onClick={() => toggle('pendingRole', 'DH')} testId="card-pending-dh" />}
          {intern && <StatCard label="Pending CEO reviews" value={c.pendingCeo} active={filters.pendingRole === 'CEO'} onClick={() => toggle('pendingRole', 'CEO')} testId="card-pending-ceo" />}
          <StatCard label="Pending HR decisions" value={c.pendingHr} tone="warn" active={filters.pendingRole === 'HR'} onClick={() => toggle('pendingRole', 'HR')} />
          <StatCard label="Overdue" value={c.overdue} tone="danger" active={filters.window === 'OVERDUE'} onClick={() => toggle('window', 'OVERDUE')} />
          {!intern && <StatCard label="Confirmed" value={c.confirmed} active={filters.window === 'CONFIRMED'} onClick={() => toggle('window', 'CONFIRMED')} />}
          <StatCard label={intern ? 'Extended internships' : 'Extended probation'} value={c.extended} active={filters.window === 'EXTENDED'} onClick={() => toggle('window', 'EXTENDED')} />
          {!intern && (c.withoutRecord ?? 0) > 0 && <StatCard label="No confirmation record" value={c.withoutRecord ?? 0} active={filters.status === 'NO_RECORD'} onClick={() => toggle('status', 'NO_RECORD')} />}
          {c.configIssues > 0 && <StatCard label="Reviewer missing" value={c.configIssues} tone="danger" />}
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-xs font-semibold text-slate-600">Department
          <select className={`${selectCls} block mt-1`} value={filters.departmentId ?? ''} onChange={e => setFilters(f => ({ ...f, departmentId: e.target.value || undefined }))}>
            <option value="">All</option>{(data?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-slate-600">Employee
          <input className={`${inputCls} block mt-1 w-44`} placeholder="Name or ID" value={employee ?? ''} onChange={e => setEmployee(e.target.value || undefined)} /></label>
        <label className="text-xs font-semibold text-slate-600">Due from<input type="date" className={`${inputCls} block mt-1`} value={filters.from ?? ''} onChange={e => setFilters(f => ({ ...f, from: e.target.value || undefined }))} /></label>
        <label className="text-xs font-semibold text-slate-600">to<input type="date" className={`${inputCls} block mt-1`} value={filters.to ?? ''} onChange={e => setFilters(f => ({ ...f, to: e.target.value || undefined }))} /></label>
        <label className="text-xs font-semibold text-slate-600">Status
          <select className={`${selectCls} block mt-1`} value={filters.status ?? ''} onChange={e => setFilters(f => ({ ...f, status: e.target.value || undefined }))}>
            <option value="">All</option><option value="UPCOMING">Upcoming</option><option value="IN_REVIEW">In review</option><option value="AWAITING_HR_DECISION">{intern ? 'Awaiting HR decision' : 'Pending'}</option>
            <option value="OVERDUE">Overdue</option><option value="ON_HOLD">On hold</option>
            {intern ? <><option value="COMPLETED">Completed</option><option value="CONVERTED">Converted</option><option value="NOT_CONTINUED">Not continued</option></>
              : <><option value="CONFIRMING">Confirmed (e-mail queued)</option><option value="APPROVED">Confirmed (e-mail sent)</option><option value="NOT_CONFIRMED">Not confirmed</option><option value="NO_RECORD">No confirmation record</option></>}
          </select></label>
        <label className="text-xs font-semibold text-slate-600">Completed
          <select className={`${selectCls} block mt-1`} value={filters.window === 'COMPLETED' ? 'yes' : ''} onChange={e => setFilters(f => ({ ...f, window: e.target.value ? 'COMPLETED' : undefined }))}>
            <option value="">Any</option><option value="yes">Completed only</option></select></label>
        {Object.values(filters).some(Boolean) && <button type="button" className={btn.secondary} onClick={() => { setEmployee(undefined); setFilters({}); }}>Reset filters</button>}
      </div>
      {!data ? <Spinner /> : data.rows.length === 0 && without.length === 0 ? (
        <p className="text-sm text-slate-500 rounded-2xl border border-dashed border-slate-200 p-6 text-center">No {intern ? 'internship reviews' : 'confirmations'} match these filters.</p>
      ) : (
        <>
          <ul className="sm:hidden space-y-2" data-testid="review-list-mobile">
            {data.rows.map(r => <MobileRow key={r.id} r={r} confirmCell={intern ? null : <ConfirmCell r={r} canConfirm={canConfirm} busy={confirming === r.id} disabled={!!confirming} onConfirm={confirm} />}
              extendCell={intern ? null : <ExtendCell r={r} canExtend={canConfirm} disabled={!!confirming} onExtend={setExtending} />} />)}
            {without.map(w => <WithoutRecordMobile key={w.employeeKey} w={w} />)}
          </ul>
          <div className="hidden sm:block overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="min-w-full text-xs" data-testid="review-table">
              <thead className="bg-slate-50 text-slate-600"><tr>
                {(intern ? ['Employee', 'Department', 'Designation', 'Type', 'Joining', 'Completion', 'Remaining', 'Department Head', 'CEO', 'HR', 'Status', '']
                  : ['Employee', 'Department', 'Designation', 'Type', 'Joining Date', 'Confirmation Date', 'Remaining', 'Status', 'Extend', 'Confirm']).map(h =>
                  <th key={h} scope="col" className="px-3 py-2 text-left font-semibold whitespace-nowrap">{h}</th>)}
              </tr></thead>
              <tbody>{data.rows.map(r => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2">{intern || r.self ? <p className="font-semibold text-slate-900">{r.employeeName}{r.self && <YouTag />}</p>
                    : <button type="button" className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline text-left" onClick={() => openReview(r.id)} title="View details" aria-label={`${r.employeeName}, view details`}>{r.employeeName}</button>}
                    <p className="text-slate-500">{r.employeeCode}</p>
                    {r.configIssue && <p className="text-rose-700">{configIssueText(r.configIssue)}</p>}</td>
                  <td className="px-3 py-2">{r.department ?? '–'}</td><td className="px-3 py-2">{r.designation ?? '–'}</td><td className="px-3 py-2">{r.employmentType ?? '–'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.joiningDate)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.dueDate)}{r.round > 1 && <span className="block text-slate-500">was {fmtDate(r.originalEnd)}</span>}</td>
                  <td className={`px-3 py-2 whitespace-nowrap ${r.daysLeft < 0 && r.status === 'PENDING' ? 'text-rose-700 font-semibold' : ''}`}>{intern ? daysText(r) : <RemainingCell r={r} />}</td>
                  {intern && <><td className="px-3 py-2"><ReportStatus status={r.dh.status} /></td><td className="px-3 py-2"><ReportStatus status={r.ceo.status} /></td></>}
                  {intern && <td className="px-3 py-2"><ReportStatus status={r.hr.status} /></td>}
                  <td className="px-3 py-2"><OverallStatus status={intern ? r.overall : confirmationStatus(r)} /></td>
                  {intern ? <td className="px-3 py-2"><button type="button" className={btn.secondary} onClick={() => openReview(r.id)}>View details</button></td>
                    : <><td className="px-3 py-2"><ExtendCell r={r} canExtend={canConfirm} disabled={!!confirming} onExtend={setExtending} /></td>
                      <td className="px-3 py-2"><ConfirmCell r={r} canConfirm={canConfirm} busy={confirming === r.id} disabled={!!confirming} onConfirm={confirm} /></td></>}
                </tr>))}
                {without.map(w => <WithoutRecordRow key={w.employeeKey} w={w} />)}
              </tbody>
            </table>
          </div>
        </>
      )}
      {extending && data && <ExtendModal r={extending} today={data.today} onClose={() => setExtending(null)} onSubmit={extend} />}
    </div>
  );
};

const confirmed = (r: ReviewRow) => r.status === 'CONFIRMING' || r.status === 'APPROVED';

/** The same "due within 10 days" window as the card of that name: from here on HR may confirm. Earlier records read "Not yet due". */
const CONFIRM_WINDOW_DAYS = 10;
/** Who may be confirmed now: an open record that is overdue, pending (review started or due within the window), on hold or already extended by HR (HR may confirm it early). Other upcoming ones are not due yet. */
const dueForConfirmation = (r: ReviewRow) =>
  (r.status === 'PENDING' || r.status === 'ON_HOLD') && (r.status === 'ON_HOLD' || r.extensionCount > 0 || r.overall !== 'UPCOMING' || r.daysLeft <= CONFIRM_WINDOW_DAYS);

/** The Status column for Employee Confirmations: Confirmed (also while the e-mail is still queued, it is HR's decision that counts), Overdue, Pending, Upcoming. */
const confirmationStatus = (r: ReviewRow) => {
  if (confirmed(r)) return 'APPROVED';
  // HR extended the probation: "Probation Extended" until the revised date passes (then it is Overdue again, as before) or HR confirms
  if (r.extensionCount > 0 && (r.status === 'PENDING' || r.status === 'ON_HOLD') && r.overall !== 'OVERDUE') return 'PROBATION_EXTENDED';
  return r.overall === 'AWAITING_HR_DECISION' || r.overall === 'IN_REVIEW' ? 'PENDING' : r.overall;
};

/** Remaining: days left / overdue while open; "Completed" once confirmed, with when, by whom and how late that was (history is kept, the due date is not moved). */
const RemainingCell: React.FC<{ r: ReviewRow }> = ({ r }) => {
  if (!confirmed(r)) return <>{daysText(r)}</>;
  const late = r.confirmedDaysLate ?? 0;
  const note = [r.confirmedAt ? `Confirmed ${fmtDate(r.confirmedAt)}` : null, r.confirmedBy ? `by ${r.confirmedBy.name}` : null, late > 0 ? `${late} day${late === 1 ? '' : 's'} late` : null].filter(Boolean).join(' · ');
  return <><span className="font-semibold text-emerald-700">Completed</span>{note && <span className="block text-[11px] font-normal text-slate-500">{note}</span>}</>;
};

/** What the screen shows right after a successful confirm: the row as Confirmed, the headline counts moved, and the row dropped from a filter it no longer fits. */
function applyConfirmed(d: ReviewList, before: ReviewRow, res: ReviewRow & { duplicate?: boolean }, filters: Filters): ReviewList {
  if (confirmed(before)) return d;
  const patch: Partial<ReviewRow> = { status: res.status, overall: res.overall, decision: res.decision, decidedAt: res.decidedAt, hr: res.hr,
    confirmedAt: res.confirmedAt, confirmedBy: res.confirmedBy, confirmedDaysLate: res.confirmedDaysLate };
  const fitsFilters = (!filters.status || filters.status === res.overall) && (!filters.window || ['CONFIRMED', 'COMPLETED', 'EXTENDED'].includes(filters.window))
    && filters.pendingRole !== 'HR';
  const wasPendingHr = ['AWAITING_HR_DECISION', 'OVERDUE', 'ON_HOLD'].includes(before.overall);
  const cards = { ...d.cards };
  if (before.overall === 'OVERDUE') cards.overdue = Math.max(0, cards.overdue - 1);
  if (wasPendingHr) cards.pendingHr = Math.max(0, cards.pendingHr - 1);
  if (before.status === 'PENDING' && before.daysLeft >= 0) {
    cards.upcoming = Math.max(0, cards.upcoming - 1);
    if (before.daysLeft <= 10) cards.due10 = Math.max(0, cards.due10 - 1);
    if (before.daysLeft <= 4) cards.due4 = Math.max(0, cards.due4 - 1);
  }
  cards.confirmed += 1;
  return { ...d, cards, rows: d.rows.flatMap(x => (x.id !== before.id ? [x] : fitsFilters ? [{ ...x, ...patch }] : [])) };
}

/**
 * The Confirm column: a Confirm button for authorized HR on a record that is due (overdue, pending, on hold); "Not yet due" for upcoming ones;
 * a disabled "Confirmed ✓" once done. The database refuses anyone else however the button was reached.
 */
const ConfirmCell: React.FC<{ r: ReviewRow; canConfirm: boolean; busy: boolean; disabled: boolean; onConfirm: (r: ReviewRow) => void }> = ({ r, canConfirm, busy, disabled, onConfirm }) => {
  if (confirmed(r)) {
    return <button type="button" disabled className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 whitespace-nowrap cursor-default opacity-90" data-testid="confirmed-label">Confirmed ✓</button>;
  }
  if (r.status !== 'PENDING' && r.status !== 'ON_HOLD') return <span className="text-slate-400">–</span>;
  if (r.self && !r.canSelfConfirm) return <OwnCell />;
  if (!dueForConfirmation(r)) return <span className="text-slate-500 whitespace-nowrap" data-testid="not-yet-due">Not yet due</span>;
  // not a silent dash: the screen says why there is no button (the database decides, and refuses the call anyway)
  if (!canConfirm) return <span className="text-slate-400 whitespace-nowrap" title="Only HR can confirm an employee. If you work in HR and see this, ask the Super Admin to check your access." data-testid="confirm-no-access">No access</span>;
  return (
    <button type="button" className={`${btn.green} whitespace-nowrap`} disabled={disabled} onClick={() => onConfirm(r)}
      aria-label={`Confirm ${r.employeeName}`} data-testid="confirm-employee">
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <CheckCircle2 className="w-3.5 h-3.5" aria-hidden />}{busy ? 'Confirming…' : 'Confirm'}
    </button>
  );
};

const YouTag: React.FC = () => <span className="ml-1 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">You</span>;
/** HR's own confirmation: nobody confirms or extends themselves (the database refuses it too). */
const OwnCell: React.FC = () => <span className="text-slate-500" data-testid="own-confirmation">Another HR member confirms you</span>;

const withoutText = (w: EmployeeWithoutConfirmation) =>
  w.reason === 'NO_JOINING_DATE' ? 'Joining date missing: add it in the employee profile'
    : w.reason === 'NOT_OPENED_YET' ? 'Added by the next daily check' : 'Six months completed; no confirmation recorded in the CRM';

/** An active employee without a confirmation record: on the page so nobody is missing; there is nothing to open, extend or confirm. */
const WithoutRecordRow: React.FC<{ w: EmployeeWithoutConfirmation }> = ({ w }) => (
  <tr className="border-t border-slate-100" data-testid="without-record">
    <td className="px-3 py-2"><p className="font-semibold text-slate-900">{w.employeeName}{w.self && <YouTag />}</p><p className="text-slate-500">{w.employeeCode}</p></td>
    <td className="px-3 py-2">{w.department ?? '–'}</td><td className="px-3 py-2">{w.designation ?? '–'}</td><td className="px-3 py-2">{w.employmentType ?? '–'}</td>
    <td className="px-3 py-2 whitespace-nowrap">{fmtDate(w.joiningDate)}</td><td className="px-3 py-2 whitespace-nowrap">{fmtDate(w.sixMonths)}</td>
    <td className="px-3 py-2 text-slate-500">{withoutText(w)}</td><td className="px-3 py-2"><OverallStatus status="NO_RECORD" /></td>
    <td className="px-3 py-2 text-slate-400">–</td><td className="px-3 py-2 text-slate-400">–</td>
  </tr>
);
const WithoutRecordMobile: React.FC<{ w: EmployeeWithoutConfirmation }> = ({ w }) => (
  <li className="rounded-2xl border border-slate-200 bg-white p-3 space-y-1" data-testid="without-record">
    <div className="flex items-start justify-between gap-2"><p className="font-bold text-slate-900 text-sm">{w.employeeName}{w.self && <YouTag />}</p><OverallStatus status="NO_RECORD" /></div>
    <p className="text-xs text-slate-500">{w.employeeCode} · {w.department ?? '–'} · {w.designation ?? '–'}</p>
    <p className="text-xs text-slate-700">Joined {fmtDate(w.joiningDate)} · {withoutText(w)}</p>
  </li>
);

const MobileRow: React.FC<{ r: ReviewRow; confirmCell: React.ReactNode; extendCell?: React.ReactNode }> = ({ r, confirmCell, extendCell }) => (
  <li className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2">
    <button type="button" disabled={r.self} onClick={() => openReview(r.id)} className="w-full text-left space-y-1">
      <div className="flex items-start justify-between gap-2"><p className="font-bold text-slate-900 text-sm">{r.employeeName}{r.self && <YouTag />}</p><OverallStatus status={confirmCell ? confirmationStatus(r) : r.overall} /></div>
      <p className="text-xs text-slate-500">{r.employeeCode} · {r.department ?? '–'} · {r.designation ?? '–'}</p>
      <p className="text-xs text-slate-700">Due {fmtDate(r.dueDate)} · {confirmCell ? <RemainingCell r={r} /> : daysText(r)}</p>
      {!confirmCell && <div className="flex flex-wrap gap-1 text-[11px] text-slate-600">DH <ReportStatus status={r.dh.status} /> CEO <ReportStatus status={r.ceo.status} /> HR <ReportStatus status={r.hr.status} /></div>}
    </button>
    {confirmCell && <div className="flex justify-end gap-2">{extendCell}{confirmCell}</div>}
  </li>
);

export default EmployeeReviews;
