import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FileDown, Search } from 'lucide-react';
import type { CrocHrOptions, CrocReport, CrocReportDesignationFilter, CrocReportDivision, CrocReportJobRole, CrocReportPerson, CrocReportSection } from '../../../../shared/contracts';
import { crocReportApi, type CrocReportFilter } from '../../../lib/api/crocodialReports';
import { perfApi } from '../../../lib/api/employeePerformance';
import { savePdf } from '../../../lib/api/designStudioWeekly';
import { errorMessage } from '../../../lib/api/client';
import { useLatestRequest } from '../../../lib/latestRequest';
import { toast } from '../../feedback/AppFeedback';
import { DIVISION_LABEL, dayText, periodText, roleLabel } from './format';
import { HrEmployeeActivityPanel } from './HrEmployeeActivityPanel';
import { HrSyncAll } from './HrSyncAll';
import { rangeOf, stepAnchor, todayIst, type PeriodMode } from './period';
import { ui } from '../ui';

/**
 * HR > Crocodial Activity > Employee activity (migration 20270503000100): HR reads the Crocodial activity of the people in its scope directly: nobody has to
 * export or send anything. Employees are listed department by department, Sales and Support apart; HR filters by department, job role (Sales) or designation (Support) and name and by
 * period (daily, weekly, monthly with Previous / Next for history, or a custom range); opens one employee's activity, and downloads that employee's PDF or a
 * consolidated department PDF. Which people HR may see is decided by the database (central HR: every department; a Department HR: their own).
 */
const DESIGNATIONS: { value: CrocReportDesignationFilter; label: string }[] = [
  { value: 'DEPARTMENT_HEAD', label: 'Department Head' }, { value: 'TEAM_HEAD', label: 'Team Lead' }, { value: 'TEAM_MEMBER', label: 'Team Member' }
];
/**
 * Sales people are filtered and listed by their operational JOB ROLE (migration 20270602000100), never by the hierarchy designation (Department Head /
 * Team Lead / Team Member): a Team Lead can be a Sales Executive. These choices are fixed, so they are there whether or not anyone has data.
 * Support keeps the designation filter.
 */
export const JOB_ROLES: { value: CrocReportJobRole; label: string }[] = [
  { value: 'TELECALLER', label: 'Telecaller' }, { value: 'BUSINESS_ASSOCIATE', label: 'Business Associate' }, { value: 'SALES_EXECUTIVE', label: 'Sales Executive' }
];
const JOB_ROLE_LABEL: Record<CrocReportJobRole, string> = { TELECALLER: 'Telecaller', BUSINESS_ASSOCIATE: 'Business Associate', SALES_EXECUTIVE: 'Sales Executive' };
const MODES: { id: PeriodMode; label: string }[] = [{ id: 'day', label: 'Daily' }, { id: 'week', label: 'Weekly' }, { id: 'month', label: 'Monthly' }, { id: 'custom', label: 'Custom' }];
/** "12 Dec 2026" of an instant, in India. */
const activityDay = (iso: string) => dayText(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)));

/** A searchable dropdown: type to narrow the names; "All Employees" clears the choice. */
const EmployeePicker: React.FC<{ people: { id: string; name: string }[]; value: { id: string; name: string } | null; onChange: (p: { id: string; name: string } | null) => void }> = ({ people, value, onChange }) => {
  const [text, setText] = useState('');
  const [openList, setOpenList] = useState(false);
  const shown = people.filter(p => !text.trim() || p.name.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 200);
  useEffect(() => { setText(value ? value.name : ''); }, [value]);
  const pick = (p: { id: string; name: string } | null) => { onChange(p); setOpenList(false); setText(p ? p.name : ''); };
  return (
    <span className="relative mt-0.5 block">
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
      <input type="text" role="combobox" aria-expanded={openList} aria-controls="hr-employee-list" aria-label="Employee Name" className={`${ui.input} pl-8`} placeholder="All Employees" value={text}
        onFocus={() => setOpenList(true)} onChange={e => { setText(e.target.value); setOpenList(true); }}
        onBlur={() => setTimeout(() => { setOpenList(false); setText(value ? value.name : ''); }, 150)}
        onKeyDown={e => { if (e.key === 'Escape') setOpenList(false); if (e.key === 'Enter' && shown.length === 1) pick(shown[0]); }} />
      {openList ? (
        <ul id="hr-employee-list" role="listbox" className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg">
          <li role="option" aria-selected={!value} className="cursor-pointer px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50" onMouseDown={e => { e.preventDefault(); pick(null); }}>All Employees</li>
          {shown.map(p => <li key={p.id} role="option" aria-selected={value?.id === p.id} className="cursor-pointer px-3 py-1.5 hover:bg-slate-50" onMouseDown={e => { e.preventDefault(); pick(p); }}>{p.name}</li>)}
          {shown.length === 0 ? <li className="px-3 py-1.5 text-slate-500">No employee matches</li> : null}
        </ul>
      ) : null}
    </span>
  );
};

export const HrEmployeeActivity: React.FC = () => {
  const [mode, setMode] = useState<PeriodMode>('day');
  const [anchor, setAnchor] = useState(todayIst());
  const [customFrom, setCustomFrom] = useState(todayIst());
  const [customTo, setCustomTo] = useState(todayIst());
  // the department choice is a department and a side, e.g. "<id>|SALES" (Sales and Support are listed separately)
  const [scope, setScope] = useState('');
  const [designation, setDesignation] = useState<'' | CrocReportDesignationFilter>('');
  const [jobRole, setJobRole] = useState<'' | CrocReportJobRole>('');
  const [employee, setEmployee] = useState<{ id: string; name: string } | null>(null);
  const [options, setOptions] = useState<CrocHrOptions | null>(null);
  const [report, setReport] = useState<CrocReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const latest = useLatestRequest();

  const [from, to] = mode === 'custom' ? [customFrom, customTo] : rangeOf(mode, anchor);
  const rangeOk = !!from && !!to && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 < 93;
  const [scopeDept, scopeDiv] = scope ? (scope.split('|') as [string, CrocReportDivision]) : [undefined, undefined];
  // a Support department is filtered by designation; Sales (and "All departments") by job role
  const bySupport = scopeDiv === 'SUPPORT';
  const filter: CrocReportFilter = useMemo(() => ({ from, to, departmentId: scopeDept, division: scopeDiv, designation: bySupport ? designation || undefined : undefined, jobRole: bySupport ? undefined : jobRole || undefined }),
    [from, to, scopeDept, scopeDiv, designation, jobRole, bySupport]);

  useEffect(() => { crocReportApi.hrOptions().then(setOptions).catch(() => setOptions({ departments: [] })); }, []);
  const load = useCallback(() => {
    if (!rangeOk) return;
    const current = latest();
    setError('');
    setReport(null);
    crocReportApi.hrActivity(filter).then(r => { if (current()) setReport(r); }).catch(e => { if (current()) setError(errorMessage(e)); });
  }, [filter, rangeOk, latest]);
  useEffect(load, [load]);

  const run = async (key: string, job: () => Promise<{ fileName: string; contentBase64: string }>) => {
    setBusy(key);
    try { savePdf(await job()); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  const sections = report?.sections ?? [];
  // a Sales department's PDF is the role-wise one (Telecaller, Business Associate and Sales Executive apart; one role when the Job Role filter is set); Support keeps the Crocodial one
  const salesPdf = (departmentId: string) => perfApi.pdf(jobRole ? 'DESIGNATION' : 'DEPARTMENT', { from, to, departmentId, designation: jobRole || undefined });
  const everyone = useMemo(() => [...new Map(sections.flatMap(s => s.people).map(p => [p.profileId, { id: p.profileId, name: p.name }])).values()].sort((a, b) => a.name.localeCompare(b.name)), [sections]);
  // a chosen employee who is not in the new department / period list is dropped
  useEffect(() => { if (report && employee && !everyone.some(p => p.id === employee.id)) setEmployee(null); }, [report, employee, everyone]);
  const employeeRole = (() => { const x = employee ? sections.flatMap(sec => sec.people.map(pp => ({ ...pp, division: sec.division }))).find(pp => pp.profileId === employee.id) : undefined; return x?.division === 'SALES' ? x.jobRole ?? null : null; })();
  // Sales first, then Support; within a side, by department
  const sides = (['SALES', 'SUPPORT'] as CrocReportDivision[]).map(d => ({
    division: d,
    sections: sections.filter(s => s.division === d)
      .map(s => ({ s, people: s.people.filter(p => !employee || p.profileId === employee.id) })).filter(x => x.people.length > 0)
  })).filter(x => x.sections.length > 0);

  const label = mode === 'custom' ? periodText(from, to) : mode === 'day' ? dayText(from) : mode === 'week' ? `${dayText(from)} to ${dayText(to)}` :
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${from}T00:00:00Z`));
  const row = (p: CrocReportPerson, s: CrocReportSection) => (
    <tr key={p.profileId} data-testid="hr-employee-row">
      <td className="px-3 py-2 font-semibold text-slate-800">{p.name}</td>
      <td className="px-3 py-2">{p.departmentName}</td>
      {s.division === 'SALES' && p.jobRole !== undefined ? (
        // the operational job role; the hierarchy designation (Team Lead ...) stays visible but is not what Sales is listed or filtered by
        <td className="px-3 py-2" data-testid="hr-job-role">{p.jobRole ? JOB_ROLE_LABEL[p.jobRole] : <span className="text-amber-700">Not assigned</span>}<span className="block text-[11px] text-slate-500">{roleLabel(p.designation)}</span></td>
      ) : (
        <td className="px-3 py-2">{roleLabel(p.designation)}{p.roleDetail ? <span className="block text-[11px] text-slate-500">{p.roleDetail}</span> : null}</td>
      )}
      <td className="whitespace-nowrap px-3 py-2">
        {!p.available ? <span className="text-amber-700">Not synced yet</span> : p.lastActivityAt ? activityDay(p.lastActivityAt) : <span className="text-slate-500">No activity</span>}
      </td>
      <td className="px-3 py-2">
        <div className="flex gap-1.5">
          <button type="button" className={ui.btn.secondarySm} onClick={() => setEmployee({ id: p.profileId, name: p.name })} aria-label={`View activity of ${p.name}`}>View Activity</button>
          <button type="button" className={ui.btn.secondarySm} disabled={busy === p.profileId} onClick={() => run(p.profileId, () => p.jobRole && s.division === 'SALES'
            // a Sales employee with a job role gets the report of that role (the Employee Performance one), date by date for a week; Support keeps the Crocodial one
            ? perfApi.pdf('INDIVIDUAL', { from, to, profileId: p.profileId }, mode === 'week' ? 'weekly' : undefined)
            : crocReportApi.hrEmployeePdf(p.profileId, from, to, mode === 'week' ? 'daily' : undefined))} aria-label={`Download PDF of ${p.name}`}>
            <FileDown className="h-3.5 w-3.5" aria-hidden /> {busy === p.profileId ? 'Preparing…' : 'Download PDF'}
          </button>
        </div>
      </td>
    </tr>
  );

  return (
    <div className="space-y-3" data-testid="hr-employee-activity">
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
              ? <input type="date" className="rounded-md border border-slate-200 px-1.5 py-0.5 text-xs" value={anchor} onChange={e => e.target.value && setAnchor(e.target.value)} aria-label="Date" data-testid="hr-period-label" />
              : <span className="min-w-[10rem] text-center text-xs font-semibold text-slate-700" data-testid="hr-period-label">{label}</span>}
            <button type="button" className={ui.btn.ghostSm} onClick={() => setAnchor(a => stepAnchor(mode, a, 1))} aria-label="Next period"><ChevronRight className="h-4 w-4" aria-hidden /></button>
          </span>
        )}
      </div>
      {!rangeOk ? <p className="text-xs text-rose-700" role="alert">Choose a start date on or before the end date, at most 93 days apart.</p> : null}
      <div className="flex sm:justify-end"><HrSyncAll lastSyncAt={sections.map(s => s.lastSyncAt).filter(Boolean).sort()[0] ?? null} onCompleted={load} /></div>

      <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3" role="search" aria-label="Filter employees">
        <label className="text-[11px] font-semibold text-slate-500">Department
          <select className={`${ui.select} mt-0.5`} value={scope} onChange={e => { setScope(e.target.value); setEmployee(null); setDesignation(''); setJobRole(''); }}>
            <option value="">All departments</option>
            {(['SALES', 'SUPPORT'] as CrocReportDivision[]).map(d => {
              const list = (options?.departments ?? []).filter(x => x.divisions.includes(d));
              return list.length ? <optgroup key={d} label={DIVISION_LABEL[d]}>{list.map(x => <option key={`${x.id}|${d}`} value={`${x.id}|${d}`}>{x.name}</option>)}</optgroup> : null;
            })}
          </select>
        </label>
        {bySupport ? (
          <label className="text-[11px] font-semibold text-slate-500">Designation
            <select className={`${ui.select} mt-0.5`} value={designation} onChange={e => setDesignation(e.target.value as '' | CrocReportDesignationFilter)}>
              <option value="">All designations</option>
              {DESIGNATIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </label>
        ) : (
          <label className="text-[11px] font-semibold text-slate-500">Job Role
            <select className={`${ui.select} mt-0.5`} value={jobRole} onChange={e => setJobRole(e.target.value as '' | CrocReportJobRole)}>
              <option value="">All Job Roles</option>
              {JOB_ROLES.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </label>
        )}
        <div className="text-[11px] font-semibold text-slate-500">Employee Name
          <EmployeePicker people={everyone} value={employee} onChange={setEmployee} />
        </div>
      </div>

      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
      {!report && !error && rangeOk ? <p className="text-xs text-slate-500" role="status">Loading…</p> : null}
      {report && !report.hasData ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="hr-employee-empty">No connected employees match these filters.</p> : null}
      {report && report.hasData && sides.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="hr-employee-empty">No employees to show.</p> : null}
      {report?.hasData ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">Source: Crocodial (read-only){sections.some(s => s.lastSyncAt) ? ` · oldest synchronisation in view: ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(sections.map(s => s.lastSyncAt).filter(Boolean).sort()[0]!))} IST` : ''}</p>
          <button type="button" className={ui.btn.secondarySm} disabled={busy === 'all'} onClick={() => run('all', () => scopeDiv === 'SALES' && scopeDept ? salesPdf(scopeDept) : crocReportApi.hrPdf(filter))} data-testid="hr-consolidated-pdf">
            <FileDown className="h-3.5 w-3.5" aria-hidden /> {busy === 'all' ? 'Preparing…' : scope ? 'Download Department Report' : 'Download All Departments Report'}
          </button>
        </div>
      ) : null}
      {employee ? <HrEmployeeActivityPanel key={`${employee.id}|${from}|${to}|${mode === 'week'}`} profileId={employee.id} name={employee.name} from={from} to={to} byDay={mode === 'week'} jobRole={employeeRole} onClose={() => setEmployee(null)} /> : null}
      {sides.map(side => (
        <section key={side.division} className="space-y-2" aria-label={`${DIVISION_LABEL[side.division]} employees`} data-testid={`hr-side-${side.division.toLowerCase()}`}>
          <h2 className="text-sm font-bold text-slate-800">{DIVISION_LABEL[side.division]}</h2>
          {side.sections.map(({ s, people }) => (
            <div key={s.departmentId} className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-600">{s.departmentName} <span className="font-normal text-slate-500">· {people.length} employee{people.length === 1 ? '' : 's'}</span></h3>
                {!scope ? <button type="button" className={ui.btn.ghostSm} disabled={busy === `${s.departmentId}:${s.division}`} aria-label={`Download the ${s.departmentName} ${DIVISION_LABEL[s.division]} department PDF`}
                  onClick={() => run(`${s.departmentId}:${s.division}`, () => s.division === 'SALES' ? salesPdf(s.departmentId) : crocReportApi.hrPdf({ ...filter, departmentId: s.departmentId, division: s.division }))}>
                  <FileDown className="h-3.5 w-3.5" aria-hidden /> Department PDF
                </button> : null}
              </div>
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs" aria-label={`${s.departmentName} ${DIVISION_LABEL[s.division]} employees`}>
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr>{['Employee Name', 'Department', s.division === 'SALES' ? 'Job Role' : 'Designation', 'Activity Date', 'Actions'].map(h => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-100">{people.map(p => row(p, s))}</tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
};
export default HrEmployeeActivity;
