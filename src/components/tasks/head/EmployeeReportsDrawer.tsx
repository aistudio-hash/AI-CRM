import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EmployeeDailyReport, EmployeeDailyReports } from '../../../../shared/contracts';
import { ApiError } from '../../../lib/api/client';
import { workReportsApi } from '../../../lib/api/workReports';
import { formatClock, formatDay, OFFICE_TZ } from '../../../lib/officeTime';
import { SideDrawer } from '../../common/SideDrawer';
import { Avatar, fieldCls, ghostBtn, LoadingLine, Tabs } from './headParts';
import { periodRange, type ReportPeriod } from './viewReportPeriod';

/**
 * Task Reports > View Report: one employee's submitted daily reports, with what they actually wrote (Work Completed, Work Pending, Additional Note),
 * newest first, read in a side panel without leaving Task Reports. The database decides whose reports the caller may read
 * (employee_daily_reports, 20270428000200); this component only asks, and shows the refusal in words if there is one.
 */

const PAGE = 20;
const dateCls = `${fieldCls.replace('w-full ', '')} w-44`;
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');

const officeDayOf = (iso: string): string => new Date(iso).toLocaleDateString('en-CA', { timeZone: OFFICE_TZ });
/** "12 Nov 2026 · 06:42 PM" in office time. */
export const submittedLabel = (iso: string | null): string => (iso ? `${formatDay(officeDayOf(iso))} · ${formatClock(iso)}` : 'Not recorded');

const PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: 'today', label: 'Today' }, { id: 'week', label: 'Last 7 Days' }, { id: 'month', label: 'Last 30 Days' }, { id: 'all', label: 'All Time' }, { id: 'custom', label: 'Custom Date Range' }
];

const Field: React.FC<{ label: string; text: string | null }> = ({ label, text }) => (
  <div>
    <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</dt>
    {text ? (
      <dd className="mt-1 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap break-words">{text}</dd>
    ) : (
      <dd className="mt-1 text-sm italic text-slate-400">Not provided</dd>
    )}
  </div>
);

const ReportCard: React.FC<{ r: EmployeeDailyReport; employee: EmployeeDailyReports['employee'] | null; fallbackName: string }> = ({ r, employee, fallbackName }) => (
  <li className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3" data-testid="employee-report">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="text-sm font-extrabold text-slate-900">Report for {formatDay(r.reportDate)}</div>
        <div className="text-xs text-slate-500">
          {employee?.name ?? fallbackName}{employee?.designation ? ` · ${employee.designation}` : ''}{employee?.department ? ` · ${employee.department}` : ''}
        </div>
      </div>
      {r.status === 'REVISION_REQUIRED' || r.status === 'REJECTED' ? (
        <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">{r.status === 'REJECTED' ? 'Not accepted' : 'Sent back for correction'}</span>
      ) : null}
    </div>
    <dl className="space-y-3">
      <Field label="Work Completed" text={r.workCompleted} />
      <Field label="Work Pending" text={r.workPending} />
      <Field label="Additional Note" text={r.additionalNote} />
    </dl>
    <div className="border-t border-slate-100 pt-2 text-xs text-slate-500 space-y-0.5">
      <div>Submitted on <span className="font-semibold text-slate-700">{submittedLabel(r.submittedAt)}</span></div>
      {r.lastEditedAt ? <div>Edited and resubmitted on <span className="font-semibold text-slate-700">{submittedLabel(r.lastEditedAt)}</span>; this is the latest saved text</div> : null}
      {r.assignedTaskCount === 0 ? <div>Written without an assigned task</div> : null}
    </div>
  </li>
);

export const EmployeeReportsDrawer: React.FC<{
  employeeId: string;
  employeeName: string;
  /** The Task Reports period on screen when the button was pressed: the window opens on the same one. */
  initialPeriod: Exclude<ReportPeriod, 'custom'>;
  onClose: () => void;
}> = ({ employeeId, employeeName, initialPeriod, onClose }) => {
  const [period, setPeriod] = useState<ReportPeriod>(initialPeriod);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [employee, setEmployee] = useState<EmployeeDailyReports['employee'] | null>(null);
  const [reports, setReports] = useState<EmployeeDailyReport[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [error, setError] = useState('');
  // only the newest request may change the screen: a quick switch between periods must never show the older answer
  const seq = useRef(0);

  const customInvalid = period === 'custom' && (!customFrom || !customTo ? 'Choose the start and the end date.' : customTo < customFrom ? 'The end date must be on or after the start date.' : '');
  const range = useMemo(() => (period === 'custom' ? { from: customFrom || undefined, to: customTo || undefined } : periodRange(period)), [period, customFrom, customTo]);

  const load = useCallback((offset: number) => {
    const mine = ++seq.current;
    if (offset === 0) { setLoading(true); setReports([]); setHasMore(false); } else setMoreLoading(true);
    setError('');
    workReportsApi.employeeDaily(employeeId, { ...range, limit: PAGE, offset }).then(r => {
      if (mine !== seq.current) return;
      setEmployee(r.employee);
      // a report submitted between two pages moves the offsets: never show one twice
      setReports(prev => (offset === 0 ? r.reports : [...prev, ...r.reports.filter(x => !prev.some(p => p.id === x.id))]));
      setHasMore(r.hasMore);
    }, e => { if (mine === seq.current) setError(errText(e)); }).finally(() => { if (mine === seq.current) { setLoading(false); setMoreLoading(false); } });
  }, [employeeId, range]);

  useEffect(() => {
    if (customInvalid) { seq.current++; setReports([]); setHasMore(false); setLoading(false); setError(''); return; }
    load(0);
  }, [load, customInvalid]);

  const shownName = employee?.name ?? employeeName;
  return (
    <SideDrawer title="Daily reports" subtitle={shownName} onClose={onClose} wide>
      <div className="flex min-h-full flex-col" data-testid="employee-reports">
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3.5">
            <Avatar name={shownName} size={44} />
            <dl className="grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
              <div className="sm:col-span-2"><dt className="sr-only">Employee Name</dt><dd className="text-base font-extrabold text-slate-900 break-words" data-testid="employee-reports-name">{shownName}</dd></div>
              <div><dt className="inline text-slate-500">Designation: </dt><dd className="inline font-semibold text-slate-800">{employee?.designation ?? (employee ? 'Not set' : '…')}</dd></div>
              <div><dt className="inline text-slate-500">Department: </dt><dd className="inline font-semibold text-slate-800">{employee?.department ?? (employee ? 'Not set' : '…')}</dd></div>
            </dl>
          </div>

          <div className="space-y-2">
            <Tabs label="Report period" value={period} onChange={setPeriod} options={PERIODS} />
            {period === 'custom' ? (
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs font-semibold text-slate-600">From
                  <input type="date" className={`${dateCls} mt-1 block`} value={customFrom} max={customTo || undefined} onChange={e => setCustomFrom(e.target.value)} />
                </label>
                <label className="text-xs font-semibold text-slate-600">To
                  <input type="date" className={`${dateCls} mt-1 block`} value={customTo} min={customFrom || undefined} onChange={e => setCustomTo(e.target.value)} />
                </label>
              </div>
            ) : null}
            {customInvalid ? <p role="status" className="text-xs text-slate-500">{customInvalid}</p> : null}
          </div>

          {error ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
              {error} <button type="button" className="ml-1 font-bold underline" onClick={() => load(0)}>Try again</button>
            </div>
          ) : loading ? (
            <LoadingLine label="Loading reports…" />
          ) : customInvalid ? null : reports.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500" data-testid="employee-reports-empty">
              No daily reports submitted for the selected period.
            </p>
          ) : (
            <>
              <p className="text-xs text-slate-500" aria-live="polite">Showing {reports.length} report{reports.length === 1 ? '' : 's'}{hasMore ? ' (more below)' : ''}, latest first.</p>
              <ul className="space-y-3">{reports.map(r => <ReportCard key={r.id} r={r} employee={employee} fallbackName={employeeName} />)}</ul>
              {hasMore ? (
                <div className="flex justify-center">
                  <button type="button" className={ghostBtn} disabled={moreLoading} onClick={() => load(reports.length)}>{moreLoading ? 'Loading…' : 'Load older reports'}</button>
                </div>
              ) : null}
            </>
          )}
        </div>
        <div className="sticky bottom-0 mt-auto flex justify-end border-t border-slate-100 bg-white px-4 py-3 sm:px-5">
          <button type="button" className={ghostBtn} onClick={onClose} data-testid="employee-reports-close">Close</button>
        </div>
      </div>
    </SideDrawer>
  );
};
