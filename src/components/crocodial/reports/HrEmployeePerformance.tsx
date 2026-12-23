import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FileDown } from 'lucide-react';
import type { PerfOptions, PerfReport, PerfSection } from '../../../../shared/contracts';
import { formatPerf, PERF_DESIGNATION_LABEL, PERF_DESIGNATIONS, PERF_METRICS, type PerfDesignation } from '../../../../shared/performanceMetrics';
import { perfApi, type PerfFilter, type PerfPdfScope } from '../../../lib/api/employeePerformance';
import { savePdf } from '../../../lib/api/designStudioWeekly';
import { errorMessage } from '../../../lib/api/client';
import { toast } from '../../feedback/AppFeedback';
import { dayText, istDateTime, periodText } from './format';
import { rangeOf, stepAnchor, todayIst, type PeriodMode } from './period';
import { DemoMeetingSummaries } from '../../reports/DemoMeetingSummaries';
import { ui } from '../ui';

/**
 * HR > Employee Performance (migration 20270507000100): the performance of Telecallers, Business Associates and Sales Executives, department by
 * department. The filters depend on each other: Department > Designation (only those the department has) > Employee Name (only those of that
 * department and designation). "View Report" shows the figures; the three downloads are the individual, the designation-wise and the complete
 * department PDF. What HR may see is decided by the database; a figure that could not be read says N/A, never 0.
 */
const MODES: { id: PeriodMode; label: string }[] = [{ id: 'day', label: 'Daily' }, { id: 'week', label: 'Weekly' }, { id: 'month', label: 'Monthly' }, { id: 'custom', label: 'Custom' }];

const SectionTable: React.FC<{ s: PerfSection }> = ({ s }) => {
  const defs = PERF_METRICS[s.designation];
  const gaps = defs.filter(m => (s.unavailable[m.key] ?? 0) > 0);
  return (
    <section className="space-y-1" aria-label={`${s.departmentName} ${PERF_DESIGNATION_LABEL[s.designation]} performance`} data-testid={`perf-section-${s.designation.toLowerCase()}`}>
      <h3 className="text-sm font-bold text-slate-800">{PERF_DESIGNATION_LABEL[s.designation]} <span className="text-xs font-normal text-slate-500">· {s.departmentName} · {s.employeeCount} employee{s.employeeCount === 1 ? '' : 's'}</span></h3>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr><th scope="col" className="px-3 py-2 font-semibold">Employee</th>{defs.map(m => <th key={m.key} scope="col" className="px-3 py-2 text-right font-semibold" title={m.source}>{m.label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {s.employees.map(e => (
              <tr key={e.profileId} data-testid="perf-employee-row">
                <td className="px-3 py-2 font-semibold text-slate-800">{e.name}{e.teamName ? <span className="block text-[11px] font-normal text-slate-500">{e.teamName}</span> : null}</td>
                {defs.map(m => <td key={m.key} className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${e.metrics[m.key] == null ? 'text-amber-700' : ''}`}>{formatPerf(m.kind, e.metrics[m.key])}</td>)}
              </tr>
            ))}
            <tr className="bg-slate-50 font-bold" data-testid="perf-total-row">
              <td className="px-3 py-2">Total</td>
              {defs.map(m => <td key={m.key} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatPerf(m.kind, s.totals[m.key])}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      {gaps.length ? <p className="text-[11px] text-amber-700">N/A: the figure could not be read. Totals leave those people out: {gaps.map(m => `${m.label} (${s.unavailable[m.key]} of ${s.employeeCount})`).join(', ')}.</p> : null}
    </section>
  );
};

export const HrEmployeePerformance: React.FC = () => {
  const [mode, setMode] = useState<PeriodMode>('week');
  const [anchor, setAnchor] = useState(todayIst());
  const [customFrom, setCustomFrom] = useState(todayIst());
  const [customTo, setCustomTo] = useState(todayIst());
  const [department, setDepartment] = useState('');
  const [designation, setDesignation] = useState<'' | PerfDesignation>('');
  const [employee, setEmployee] = useState('');
  const [team, setTeam] = useState('');
  const [options, setOptions] = useState<PerfOptions | null>(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState<{ key: string; report: PerfReport } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [from, to] = mode === 'custom' ? [customFrom, customTo] : rangeOf(mode, anchor);
  const rangeOk = !!from && !!to && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 < 93;

  useEffect(() => { perfApi.options().then(setOptions).catch(e => { setError(errorMessage(e)); setOptions({ departments: [], employees: [] }); }); }, []);
  // the dependent lists: only what the chosen department (and designation) has
  const inDept = useMemo(() => (options?.employees ?? []).filter(e => e.departmentId === department), [options, department]);
  const designations = useMemo(() => PERF_DESIGNATIONS.filter(d => inDept.some(e => e.designation === d)), [inDept]);
  const people = useMemo(() => inDept.filter(e => !designation || e.designation === designation).sort((a, b) => a.name.localeCompare(b.name)), [inDept, designation]);
  // (20270607000200) the department's teams, for the team-wise PDF; absent before that migration
  const teams = useMemo(() => [...new Map(inDept.filter(e => e.teamId).map(e => [e.teamId!, e.teamName ?? 'Team'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [inDept]);
  const chosen = people.find(p => p.id === employee) ?? null;

  const filter: PerfFilter = useMemo(() => ({ from, to, departmentId: department || undefined, designation: designation || undefined, profileId: employee || undefined }), [from, to, department, designation, employee]);
  const key = JSON.stringify(filter);
  const report = shown && shown.key === key ? shown.report : null;
  const [loading, setLoading] = useState(false);

  const view = async () => {
    if (!department || !rangeOk) return;
    setLoading(true); setError('');
    try { setShown({ key, report: await perfApi.report(filter) }); } catch (e) { setError(errorMessage(e)); } finally { setLoading(false); }
  };
  const download = async (scope: PerfPdfScope) => {
    setBusy(scope);
    try {
      // each PDF names only what it needs: the others' filters never widen or narrow it
      const f: PerfFilter = scope === 'INDIVIDUAL' ? { from, to, profileId: employee }
        : scope === 'TEAM' ? { from, to, departmentId: department, teamId: team }
        : scope === 'DESIGNATION' ? { from, to, departmentId: department, designation: designation as PerfDesignation } : { from, to, departmentId: department };
      savePdf(await perfApi.pdf(scope, f));
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };

  const label = mode === 'custom' ? periodText(from, to) : mode === 'day' ? dayText(from) : mode === 'week' ? `${dayText(from)} to ${dayText(to)}` :
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${from}T00:00:00Z`));
  const once = report && department ? report.departments.find(d => d.departmentId === department)?.once : undefined;
  const hasBoth = !!report && report.sections.some(s => s.designation === 'BUSINESS_ASSOCIATE') && report.sections.some(s => s.designation === 'SALES_EXECUTIVE');

  return (
    <div className="space-y-3" data-testid="hr-employee-performance">
      <div>
        <h1 className="text-lg font-bold text-slate-900">Employee Performance</h1>
        <p className="text-xs text-slate-500">Telecallers, Business Associates and Sales Executives, from Crocodial, Appointo, Sales Pipeline, Field Visit, Proposals and Accounts.</p>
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
              : <span className="min-w-[10rem] text-center text-xs font-semibold text-slate-700" data-testid="perf-period-label">{label}</span>}
            <button type="button" className={ui.btn.ghostSm} onClick={() => setAnchor(a => stepAnchor(mode, a, 1))} aria-label="Next period"><ChevronRight className="h-4 w-4" aria-hidden /></button>
          </span>
        )}
      </div>
      {!rangeOk ? <p className="text-xs text-rose-700" role="alert">Choose a start date on or before the end date, at most 93 days apart.</p> : null}

      <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3" role="search" aria-label="Filter employees">
        <label className="text-[11px] font-semibold text-slate-500">Department
          <select className={`${ui.select} mt-0.5`} value={department} onChange={e => { setDepartment(e.target.value); setDesignation(''); setEmployee(''); setTeam(''); }}>
            <option value="">Select department</option>
            {(options?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Designation
          <select className={`${ui.select} mt-0.5`} value={designation} disabled={!department} onChange={e => { setDesignation(e.target.value as '' | PerfDesignation); setEmployee(''); }}>
            <option value="">All Designations</option>
            {designations.map(d => <option key={d} value={d}>{PERF_DESIGNATION_LABEL[d]}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Employee Name
          <select className={`${ui.select} mt-0.5`} value={employee} disabled={!department} onChange={e => setEmployee(e.target.value)}>
            <option value="">All Employees</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.name}{designation ? '' : ` (${PERF_DESIGNATION_LABEL[p.designation]})`}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={ui.btn.primary} disabled={!department || !rangeOk || loading} onClick={() => void view()} data-testid="perf-view">{loading ? 'Loading…' : 'View Report'}</button>
        <button type="button" className={ui.btn.secondary} disabled={!chosen || !rangeOk || busy === 'INDIVIDUAL'} onClick={() => void download('INDIVIDUAL')} title={chosen ? undefined : 'Choose an employee'}>
          <FileDown className="h-4 w-4" aria-hidden /> {busy === 'INDIVIDUAL' ? 'Preparing…' : 'Download Individual PDF'}
        </button>
        <button type="button" className={ui.btn.secondary} disabled={!department || !designation || !rangeOk || busy === 'DESIGNATION'} onClick={() => void download('DESIGNATION')} title={designation ? undefined : 'Choose a designation'}>
          <FileDown className="h-4 w-4" aria-hidden /> {busy === 'DESIGNATION' ? 'Preparing…' : 'Download Designation-wise PDF'}
        </button>
        {teams.length ? (
          <span className="inline-flex items-center gap-1">
            <select className={ui.select} value={team} onChange={e => setTeam(e.target.value)} aria-label="Team for the team-wise PDF">
              <option value="">Select team</option>
              {teams.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <button type="button" className={`${ui.btn.secondary} whitespace-nowrap`} disabled={!team || !rangeOk || busy === 'TEAM'} onClick={() => void download('TEAM')} title={team ? undefined : 'Choose a team'}>
              <FileDown className="h-4 w-4" aria-hidden /> {busy === 'TEAM' ? 'Preparing…' : 'Download Team-wise PDF'}
            </button>
          </span>
        ) : null}
        <button type="button" className={ui.btn.secondary} disabled={!department || !rangeOk || busy === 'DEPARTMENT'} onClick={() => void download('DEPARTMENT')}>
          <FileDown className="h-4 w-4" aria-hidden /> {busy === 'DEPARTMENT' ? 'Preparing…' : 'Download Complete Department PDF'}
        </button>
      </div>

      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error}</p> : null}
      {!department && options ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="perf-pick">{options.departments.length ? 'Choose a department, then View Report.' : 'No department with Telecallers, Business Associates or Sales Executives is available to you.'}</p> : null}
      {report && !report.hasData ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="perf-empty">No employees match these filters.</p> : null}
      {report?.hasData ? (
        <div className="space-y-4" data-testid="perf-report">
          <p className="text-xs text-slate-500">{periodText(report.from, report.to)} · generated {istDateTime(report.generatedAt)}</p>
          {report.sections.map(s => <SectionTable key={`${s.departmentId}|${s.designation}`} s={s} />)}
          {report.demoMeetings === null ? <p className="text-xs text-amber-700" role="alert">The demo meetings could not be read. View the report again.</p> : null}
          {report.demoMeetings ? (
            <section className="space-y-1" aria-label="Demo Meeting Summary" data-testid="perf-demo-meetings">
              <h3 className="text-sm font-bold text-slate-800">Demo Meeting Summary <span className="text-xs font-normal text-slate-500">· {report.demoMeetings.items.length} meeting{report.demoMeetings.items.length === 1 ? '' : 's'}</span></h3>
              {report.demoMeetings.items.length ? <DemoMeetingSummaries items={report.demoMeetings.items} showAssociate /> : <p className="text-xs text-slate-500">No demo meetings in this period.</p>}
              {report.demoMeetings.total > report.demoMeetings.items.length ? <p className="text-[11px] text-amber-700">Only the latest are listed. Choose a shorter period for the others.</p> : null}
            </section>
          ) : null}
          {once && hasBoth && !designation && !employee ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700" data-testid="perf-once">
              Department total, counted once: <b>{once.proposalsSent}</b> proposals sent · <b>{formatPerf('amount', once.amountProposed)}</b> proposed · <b>{formatPerf('amount', once.amountReceived)}</b> received (Accounts-verified).
              A proposal or payment credited to both a Business Associate and a Sales Executive is one amount here.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
export default HrEmployeePerformance;
