import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FileDown } from 'lucide-react';
import type { CrocReportCalls, PerfDaily, PerfOptions, PerfReport, PerfSection } from '../../../../shared/contracts';
import { callSummaryItems, CALL_SUMMARY_NOTE, formatPerf, PERF_CALL_SUMMARY_ROLES, PERF_DESIGNATION_LABEL, PERF_DESIGNATIONS, PERF_METRICS, type PerfDesignation } from '../../../../shared/performanceMetrics';
import { crocReportApi } from '../../../lib/api/crocodialReports';
import { perfApi, type PerfFilter, type PerfPdfScope } from '../../../lib/api/employeePerformance';
import { savePdf } from '../../../lib/api/designStudioWeekly';
import { errorMessage } from '../../../lib/api/client';
import { toast } from '../../feedback/AppFeedback';
import { dayText, istDateTime, periodText } from './format';
import { PerfDailyTable } from './PerfRoleReport';
import { rangeOf, stepAnchor, todayIst, type PeriodMode } from './period';
import { DemoMeetingSummaries } from '../../reports/DemoMeetingSummaries';
import { ui } from '../ui';

/**
 * HR > Employee Performance (migrations 20270507000100, 20270526000100): the performance of Telecallers, Business Associates and Sales Executives.
 * Filters, in this order: Employee Name (everyone HR may see, whatever their designation), Job Role (always the three roles) and Department.
 * Choosing an employee fills in their recorded job role and department; HR may pick another job role to report them as, for this report only
 * (their designation is not changed). Without an employee, a department (and optionally a job role) gives the combined report. "View Report"
 * shows the figures; the downloads are the individual, the designation-wise, the team-wise and the complete department PDF. What HR may see is decided by
 * the database; a figure that could not be read says N/A, never 0.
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

/**
 * The call summary under one Telecaller's or Business Associate's report: Total Calls, Call Duration, Incoming, Outgoing and Customers Approached, read from
 * the same HR Crocodial activity as the Crocodial Activity page. Whoever may not read Crocodial activity simply does not get this block.
 */
const CallSummary: React.FC<{ profileId: string; from: string; to: string }> = ({ profileId, from, to }) => {
  const [state, setState] = useState<{ calls: CrocReportCalls | null } | 'hidden' | null>(null);
  useEffect(() => {
    let live = true;
    setState(null);
    crocReportApi.hrEmployee(profileId, from, to, 1, 1).then(d => { if (live) setState({ calls: d.person.calls }); }).catch(() => { if (live) setState('hidden'); });
    return () => { live = false; };
  }, [profileId, from, to]);
  if (state === 'hidden') return null;
  return (
    <section className="space-y-1" aria-label="Call summary" data-testid="perf-call-summary">
      <h3 className="text-sm font-bold text-slate-800">Call summary</h3>
      {state === null ? <p className="text-xs text-slate-500" role="status">Loading…</p>
        : state.calls === null ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">Crocodial data has not been read for this employee yet, so there is no call summary (nothing is counted as zero).</p>
        : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {callSummaryItems(state.calls).map(i => (
              <div key={i.label} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{i.label}</p>
                <p className="mt-0.5 text-base font-extrabold tabular-nums text-slate-900">{i.value}</p>
              </div>
            ))}
          </div>
        )}
      <p className="text-[11px] text-slate-500">{CALL_SUMMARY_NOTE}</p>
    </section>
  );
};

export const HrEmployeePerformance: React.FC = () => {
  const [mode, setMode] = useState<PeriodMode>('week');
  const [anchor, setAnchor] = useState(todayIst());
  const [customFrom, setCustomFrom] = useState(todayIst());
  const [customTo, setCustomTo] = useState(todayIst());
  const [employee, setEmployee] = useState('');
  const [jobRole, setJobRole] = useState<'' | PerfDesignation>('');
  const [department, setDepartment] = useState('');
  const [team, setTeam] = useState('');
  const [options, setOptions] = useState<PerfOptions | null>(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState<{ key: string; report: PerfReport; daily?: PerfDaily } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [from, to] = mode === 'custom' ? [customFrom, customTo] : rangeOf(mode, anchor);
  const rangeOk = !!from && !!to && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 < 93;

  useEffect(() => { perfApi.options().then(setOptions).catch(e => { setError(errorMessage(e)); setOptions({ departments: [], employees: [] }); }); }, []);
  // every employee HR may see, whatever their job role or recorded activity; the job roles are always the three
  const people = useMemo(() => [...(options?.employees ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [options]);
  const deptName = useMemo(() => new Map((options?.departments ?? []).map(d => [d.id, d.name])), [options]);
  // (20270608000100) the department's teams, for the team-wise PDF; absent before that migration
  const teams = useMemo(() => [...new Map((options?.employees ?? []).filter(e => e.departmentId === department && e.teamId).map(e => [e.teamId!, e.teamName ?? 'Team'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [options, department]);
  const chosen = people.find(p => p.id === employee) ?? null;
  const chosenDept = chosen ? (chosen.departmentName ?? (chosen.departmentId ? deptName.get(chosen.departmentId) : null) ?? null) : null;
  // the job role the chosen employee is reported as; a role other than their recorded one is sent as reportAs (this report only)
  const role: PerfDesignation | null = chosen ? (jobRole || chosen.designation) : null;
  const reportAs = chosen && jobRole && jobRole !== chosen.designation ? jobRole : undefined;
  // a team belongs to one department
  const chooseDepartment = (id: string) => { if (id !== department) setTeam(''); setDepartment(id); };
  const chooseEmployee = (id: string) => {
    setEmployee(id);
    const p = people.find(x => x.id === id);
    if (p) { setJobRole(p.designation ?? ''); chooseDepartment(p.departmentId ?? ''); } else setJobRole('');
  };

  const filter: PerfFilter = useMemo(() => chosen ? { from, to, profileId: chosen.id, reportAs }
    : { from, to, departmentId: department || undefined, designation: jobRole || undefined }, [from, to, chosen, reportAs, department, jobRole]);
  const canView = rangeOk && (chosen ? !!role : !!department);
  const key = JSON.stringify(filter);
  const report = shown && shown.key === key ? shown.report : null;
  const daily = shown && shown.key === key ? shown.daily : undefined;
  // HR's Weekly report of one employee is date by date (a row for each date), with the parameters of their job role only
  const weeklyOne = mode === 'week' && !!chosen && !!role;
  const [loading, setLoading] = useState(false);

  const view = async () => {
    if (!canView) return;
    setLoading(true); setError('');
    try {
      const [report, d] = await Promise.all([perfApi.report(filter), weeklyOne && chosen ? perfApi.daily({ from, to, profileId: chosen.id, reportAs }) : Promise.resolve(undefined)]);
      setShown({ key, report, daily: d?.hasData ? d : undefined });
    } catch (e) { setError(errorMessage(e)); } finally { setLoading(false); }
  };
  const download = async (scope: PerfPdfScope) => {
    setBusy(scope);
    try {
      // each PDF names only what it needs: the others' filters never widen or narrow it
      const f: PerfFilter = scope === 'INDIVIDUAL' ? { from, to, profileId: employee, reportAs }
        : scope === 'TEAM' ? { from, to, departmentId: department, teamId: team }
        : scope === 'DESIGNATION' ? { from, to, departmentId: department, designation: jobRole as PerfDesignation } : { from, to, departmentId: department };
      savePdf(await perfApi.pdf(scope, f, scope === 'INDIVIDUAL' && weeklyOne ? 'weekly' : undefined));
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
        <label className="text-[11px] font-semibold text-slate-500">Employee Name
          <select className={`${ui.select} mt-0.5`} value={employee} onChange={e => chooseEmployee(e.target.value)} data-testid="perf-employee">
            <option value="">All Employees</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.name} ({p.designation ? PERF_DESIGNATION_LABEL[p.designation] : 'No job role'})</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Job Role
          <select className={`${ui.select} mt-0.5`} value={jobRole} onChange={e => setJobRole(e.target.value as '' | PerfDesignation)} data-testid="perf-job-role">
            <option value="">All Job Roles</option>
            {PERF_DESIGNATIONS.map(d => <option key={d} value={d}>{PERF_DESIGNATION_LABEL[d]}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Department
          {chosen
            ? <select className={`${ui.select} mt-0.5`} value={chosen.departmentId ?? ''} disabled aria-describedby="perf-dept-note" data-testid="perf-department">
                <option value={chosen.departmentId ?? ''}>{chosenDept ?? 'No department'}</option>
              </select>
            : <select className={`${ui.select} mt-0.5`} value={department} onChange={e => chooseDepartment(e.target.value)} data-testid="perf-department">
                <option value="">Select department</option>
                {(options?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>}
        </label>
        {chosen ? (
          <p id="perf-dept-note" className="text-[11px] text-slate-500 sm:col-span-3" data-testid="perf-chosen-note">
            {chosen.name}: recorded job role <b>{chosen.designation ? PERF_DESIGNATION_LABEL[chosen.designation] : 'none'}</b>, department <b>{chosenDept ?? 'none'}</b>.
            {reportAs ? <> Reported as <b>{PERF_DESIGNATION_LABEL[reportAs]}</b> for this report only; their recorded job role is not changed.</> : null}
            {!role ? <span className="text-amber-700"> No job role is recorded: choose the Job Role to report them as.</span> : null}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={ui.btn.primary} disabled={!canView || loading} onClick={() => void view()} data-testid="perf-view">{loading ? 'Loading…' : 'View Report'}</button>
        <button type="button" className={ui.btn.secondary} disabled={!chosen || !role || !rangeOk || busy === 'INDIVIDUAL'} onClick={() => void download('INDIVIDUAL')} title={!chosen ? 'Choose an employee' : !role ? 'Choose the job role' : undefined}>
          <FileDown className="h-4 w-4" aria-hidden /> {busy === 'INDIVIDUAL' ? 'Preparing…' : 'Download Individual PDF'}
        </button>
        <button type="button" className={ui.btn.secondary} disabled={!!chosen || !department || !jobRole || !rangeOk || busy === 'DESIGNATION'} onClick={() => void download('DESIGNATION')} title={chosen ? 'For one employee, download the individual PDF' : jobRole ? undefined : 'Choose a job role'}>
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
      {!department && !chosen && options ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="perf-pick">{people.length ? 'Choose an employee, or a department for the combined report, then View Report.' : 'No employee is available to you.'}</p> : null}
      {report?.missingRole ? <p className="rounded-xl border border-dashed border-amber-200 bg-amber-50 px-4 py-6 text-center text-sm text-amber-800" data-testid="perf-missing-role">No job role is recorded for this employee. Choose the Job Role to report them as.</p> : null}
      {report && !report.hasData && !report.missingRole ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="perf-empty">No employees match these filters.</p> : null}
      {report?.hasData ? (
        <div className="space-y-4" data-testid="perf-report">
          <p className="text-xs text-slate-500">{periodText(report.from, report.to)} · generated {istDateTime(report.generatedAt)}</p>
          {daily && report.sections.length === 1 ? <PerfDailyTable d={daily} /> : report.sections.map(s => <SectionTable key={`${s.departmentId}|${s.designation}`} s={s} />)}
          {chosen && report.sections.length === 1 && PERF_CALL_SUMMARY_ROLES.includes(report.sections[0].designation) ? <CallSummary profileId={chosen.id} from={report.from} to={report.to} /> : null}
          {report.demoMeetings === null ? <p className="text-xs text-amber-700" role="alert">The demo meetings could not be read. View the report again.</p> : null}
          {report.demoMeetings ? (
            <section className="space-y-1" aria-label="Demo Meeting Summary" data-testid="perf-demo-meetings">
              <h3 className="text-sm font-bold text-slate-800">Demo Meeting Summary <span className="text-xs font-normal text-slate-500">· {report.demoMeetings.items.length} meeting{report.demoMeetings.items.length === 1 ? '' : 's'}</span></h3>
              {report.demoMeetings.items.length ? <DemoMeetingSummaries items={report.demoMeetings.items} showAssociate /> : <p className="text-xs text-slate-500">No demo meetings in this period.</p>}
              {report.demoMeetings.total > report.demoMeetings.items.length ? <p className="text-[11px] text-amber-700">Only the latest are listed. Choose a shorter period for the others.</p> : null}
            </section>
          ) : null}
          {once && hasBoth && !jobRole && !chosen ? (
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
