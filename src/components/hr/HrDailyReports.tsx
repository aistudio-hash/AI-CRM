import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { HrDailyReportLevel, HrDailyReportRow, HrDailyReportsPage } from '../../../shared/contracts';
import { hrDailyReportsApi } from '../../lib/api/hrDailyReports';
import { errorMessage } from '../../lib/api/client';
import { useLatestRequest } from '../../lib/latestRequest';
import { dayText, istDateTime, periodText } from '../crocodial/reports/format';
import { HrSyncAll } from '../crocodial/reports/HrSyncAll';
import { rangeOf, stepAnchor, todayIst, type PeriodMode } from '../crocodial/reports/period';
import { ui } from '../crocodial/ui';

/**
 * HR > Reports > Daily Reports (migrations 20270509000100, 20270510000100): the submitted daily reports of the Department Heads, Team Leads and Team Members of one side,
 * read from the same work_reports the employees submit to. A report is visible to HR as soon as it is submitted (no approval is waited for). Filters: Employee
 * Name, Designation, Department and the date (Daily / Weekly / Monthly / Custom). "Sync Data" is the Crocodial "Sync All Employee Data" (the existing refresh), which also reloads this list. "View Report" opens Work Completed, Work Pending and the Additional Note. Which reports HR
 * may read is decided by the database (central HR: every department; a Department HR: their own).
 */
const PAGE = 25;
const MODES: { id: PeriodMode; label: string }[] = [{ id: 'day', label: 'Daily' }, { id: 'week', label: 'Weekly' }, { id: 'month', label: 'Monthly' }, { id: 'custom', label: 'Custom' }];
const LEVEL: Record<HrDailyReportLevel, string> = { DEPARTMENT_HEAD: 'Department Head', TEAM_LEAD: 'Team Lead', MEMBER: 'Team Member' };
const STATUS: Record<string, string> = {
  SUBMITTED: 'Submitted', UNDER_REVIEW: 'Submitted', PENDING_DEPARTMENT_HEAD: 'Submitted', APPROVED: 'Submitted', REJECTED: 'Returned', REVISION_REQUIRED: 'Returned'
};
const statusText = (s: string) => STATUS[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

const Part: React.FC<{ title: string; text: string | null }> = ({ title, text }) => (
  <section className="space-y-1">
    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{title}</h3>
    {text ? <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{text}</p> : <p className="text-sm italic text-slate-400">Nothing written.</p>}
  </section>
);

const ReportDialog: React.FC<{ r: HrDailyReportRow; onClose: () => void }> = ({ r, onClose }) => {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3" role="dialog" aria-modal="true" aria-label={`Daily report of ${r.employeeName}`} data-testid="hr-daily-dialog">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-slate-900">{r.employeeName}</h2>
            <p className="text-xs text-slate-500">{r.designation}{r.departmentName ? ` · ${r.departmentName}` : ''}{r.teamName ? ` · ${r.teamName}` : ''}</p>
            <p className="text-xs text-slate-500">Report date {dayText(r.reportDate)} · {statusText(r.status)}{r.submittedAt ? ` · submitted ${istDateTime(r.submittedAt)}` : ''}</p>
          </div>
          <button type="button" ref={closeRef} className={ui.btn.ghostSm} onClick={onClose} aria-label="Close"><X className="h-4 w-4" aria-hidden /></button>
        </div>
        <div className="space-y-4 overflow-y-auto px-4 py-4">
          <Part title="Work Completed" text={r.workCompleted} />
          <Part title="Work Pending" text={r.workPending} />
          <Part title="Additional Notes" text={r.additionalNote} />
        </div>
      </div>
    </div>
  );
};

export const HrDailyReports: React.FC = () => {
  const [division, setDivision] = useState<'SALES' | 'SUPPORT'>('SALES');
  const [departmentId, setDepartmentId] = useState('');
  const [mode, setMode] = useState<PeriodMode>('week');
  const [anchor, setAnchor] = useState(todayIst());
  const [customFrom, setCustomFrom] = useState(todayIst());
  const [customTo, setCustomTo] = useState(todayIst());
  const [designation, setDesignation] = useState<'' | HrDailyReportLevel>('');
  const [employeeId, setEmployeeId] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<HrDailyReportsPage | null>(null);
  const [people, setPeople] = useState<HrDailyReportsPage['people']>([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<HrDailyReportRow | null>(null);
  const latest = useLatestRequest();
  const [departments, setDepartments] = useState<NonNullable<HrDailyReportsPage['departments']>>([]);
  const label = division === 'SALES' ? 'Sales' : 'Support';

  const [from, to] = mode === 'custom' ? [customFrom, customTo] : rangeOf(mode, anchor);
  const rangeOk = !!from && !!to && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 366;

  // another side, another filter: start again
  useEffect(() => { setDepartmentId(''); setDesignation(''); setEmployeeId(''); setPage(1); setData(null); setPeople([]); setDepartments([]); setOpen(null); }, [division]);
  useEffect(() => { setPage(1); }, [from, to, designation, employeeId, departmentId]);

  const load = useCallback(() => {
    if (!rangeOk) return;
    const current = latest();
    setError('');
    setData(null);
    hrDailyReportsApi.list({ division, departmentId: departmentId || undefined, from, to, designation: designation || undefined, employeeId: employeeId || undefined, page, pageSize: PAGE })
      .then(d => { if (current()) { setData(d); setPeople(d.people); if (d.departments) setDepartments(d.departments); } })
      .catch(e => { if (current()) setError(errorMessage(e)); });
  }, [division, departmentId, from, to, designation, employeeId, page, rangeOk, latest]);
  useEffect(load, [load]);

  // the Employee Name choices follow the designation; a chosen person who no longer fits is dropped
  const choices = useMemo(() => people.filter(p => !designation || p.designation === designation), [people, designation]);
  useEffect(() => { if (employeeId && people.length && !choices.some(p => p.id === employeeId)) setEmployeeId(''); }, [choices, employeeId, people.length]);

  const periodLabel = mode === 'custom' ? periodText(from, to) : mode === 'day' ? dayText(from) : mode === 'week' ? `${dayText(from)} to ${dayText(to)}` :
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${from}T00:00:00Z`));

  return (
    <div className="space-y-3" data-testid="hr-daily-reports">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Daily Reports</h1>
          <p className="text-xs text-slate-500">Submitted daily reports of the {label} Department Heads, Team Leads and Team Members. A report appears here as soon as it is submitted.</p>
        </div>
        {/* the existing Crocodial refresh for every connected employee; the list reloads when it finishes */}
        <HrSyncAll label="Sync Data" lastSyncAt={null} hideUnknownLast onCompleted={load} />
      </div>
      <div className="flex gap-2" role="group" aria-label="Side">
        {(['SALES', 'SUPPORT'] as const).map(d => (
          <button key={d} type="button" aria-pressed={division === d} onClick={() => setDivision(d)}
            className={`rounded-full border px-4 py-1 text-xs font-semibold ${division === d ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>{d === 'SALES' ? 'Sales' : 'Support'}</button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
        {MODES.map(m => (
          <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${mode === m.id ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>{m.label}</button>
        ))}
        {mode === 'custom' ? (
          <>
            <label className="flex items-center gap-1 text-[11px] text-slate-500">From<input type="date" className="rounded-md border border-slate-200 px-1.5 py-0.5 text-xs" value={customFrom} max={customTo} onChange={e => setCustomFrom(e.target.value)} aria-label="From date" /></label>
            <label className="flex items-center gap-1 text-[11px] text-slate-500">to<input type="date" className="rounded-md border border-slate-200 px-1.5 py-0.5 text-xs" value={customTo} min={customFrom} onChange={e => setCustomTo(e.target.value)} aria-label="To date" /></label>
          </>
        ) : (
          <span className="flex items-center gap-1">
            <button type="button" className={ui.btn.ghostSm} onClick={() => setAnchor(a => stepAnchor(mode, a, -1))} aria-label="Previous period"><ChevronLeft className="h-4 w-4" aria-hidden /></button>
            {mode === 'day'
              ? <input type="date" className="rounded-md border border-slate-200 px-1.5 py-0.5 text-xs" value={anchor} onChange={e => e.target.value && setAnchor(e.target.value)} aria-label="Date" />
              : <span className="min-w-[10rem] text-center text-xs font-semibold text-slate-700" data-testid="hr-daily-period">{periodLabel}</span>}
            <button type="button" className={ui.btn.ghostSm} onClick={() => setAnchor(a => stepAnchor(mode, a, 1))} aria-label="Next period"><ChevronRight className="h-4 w-4" aria-hidden /></button>
          </span>
        )}
      </div>
      {!rangeOk ? <p className="text-xs text-rose-700" role="alert">Choose a start date on or before the end date, at most one year apart.</p> : null}

      <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3" role="search" aria-label="Filter daily reports">
        <label className="text-[11px] font-semibold text-slate-500">Department
          <select className={`${ui.select} mt-0.5`} value={departmentId} onChange={e => { setDepartmentId(e.target.value); setEmployeeId(''); }}>
            <option value="">All Departments</option>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Designation
          <select className={`${ui.select} mt-0.5`} value={designation} onChange={e => setDesignation(e.target.value as '' | HrDailyReportLevel)}>
            <option value="">All Designations</option>
            {(Object.keys(LEVEL) as HrDailyReportLevel[]).map(l => <option key={l} value={l}>{LEVEL[l]}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Employee Name
          <select className={`${ui.select} mt-0.5`} value={employeeId} onChange={e => setEmployeeId(e.target.value)}>
            <option value="">All Employees</option>
            {choices.map(p => <option key={p.id} value={p.id}>{p.name}{designation ? '' : ` (${LEVEL[p.designation]})`}</option>)}
          </select>
        </label>
      </div>

      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
      {!data && !error && rangeOk ? <p className="text-xs text-slate-500" role="status" data-testid="hr-daily-loading">Loading daily reports…</p> : null}
      {data && data.reports.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="hr-daily-empty">No daily reports have been submitted for these filters.</p> : null}
      {data && data.reports.length > 0 ? (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs" aria-label={`${label} daily reports`}>
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr>{['Employee Name', 'Designation', 'Report Date', 'Status', 'Action'].map(h => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.reports.map(r => (
                  <tr key={r.id} data-testid="hr-daily-row">
                    <td className="px-3 py-2 font-semibold text-slate-800">{r.employeeName}</td>
                    <td className="px-3 py-2">{r.designation}</td>
                    <td className="whitespace-nowrap px-3 py-2">{dayText(r.reportDate)}</td>
                    <td className="px-3 py-2"><span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">{statusText(r.status)}</span></td>
                    <td className="px-3 py-2"><button type="button" className={ui.btn.secondarySm} onClick={() => setOpen(r)} aria-label={`View report of ${r.employeeName} for ${dayText(r.reportDate)}`}>View Report</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Page {page}</span>
            <span className="flex gap-2">
              <button type="button" className={ui.btn.secondarySm} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
              <button type="button" className={ui.btn.secondarySm} disabled={!data.hasMore} onClick={() => setPage(p => p + 1)}>Next</button>
            </span>
          </div>
        </>
      ) : null}
      {open ? <ReportDialog r={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
};
export default HrDailyReports;
