import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileDown } from 'lucide-react';
import type { CrocReport, CrocReportDesignationFilter, CrocReportDivision, CrocReportOptions, CrocReportSection } from '../../../../shared/contracts';
import { crocReportApi, type CrocReportFilter } from '../../../lib/api/crocodialReports';
import { savePdf } from '../../../lib/api/designStudioWeekly';
import { errorMessage } from '../../../lib/api/client';
import { useLatestRequest } from '../../../lib/latestRequest';
import { toast } from '../../feedback/AppFeedback';
import { DIVISION_LABEL, istDateTime, percent, periodText, roleLabel, talkTime } from './format';
import { ui } from '../ui';

/**
 * The Operations Head's / Department Head's reporting tools on the Crocodial dashboard (migration 20270502000100): filters (department, division,
 * designation, employee; the period is the dashboard's own date filter above), a live report and Export PDF. (There is no "Send to HR" any more: HR reads
 * the activity directly in its own Crocodial Activity page, 20270503000100.) The report on screen is the very object the database builds for the PDF
 * (croc_report_build), so the screen and the PDF show the same figures. Department, side, designation and employee only narrow what the database already allows this person to see.
 */
const DESIGNATIONS: { value: CrocReportDesignationFilter; label: string }[] = [
  { value: 'DEPARTMENT_HEAD', label: 'Department Head' }, { value: 'TEAM_HEAD', label: 'Team Lead' }, { value: 'TEAM_MEMBER', label: 'Team Member' }
];

const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: string; tone?: 'ok' | 'bad' | 'warn' }> = ({ label, value, hint, tone }) => (
  <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2">
    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className={`mt-0.5 text-lg font-extrabold tabular-nums ${tone === 'ok' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-700' : tone === 'warn' ? 'text-amber-700' : 'text-slate-900'}`}>{value}</p>
    {hint ? <p className="text-[10px] text-slate-500">{hint}</p> : null}
  </div>
);

const SectionView: React.FC<{ s: CrocReportSection }> = ({ s }) => {
  const t = s.totals;
  const withData = s.connectedEmployees - s.unavailable;
  return (
    <section className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3" aria-label={`${s.departmentName} ${DIVISION_LABEL[s.division]}`} data-testid="croc-report-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">{s.departmentName} <span className="font-medium text-slate-500">· {DIVISION_LABEL[s.division]}</span></h3>
        <p className="text-[11px] text-slate-500">{s.connectedEmployees} employee{s.connectedEmployees === 1 ? '' : 's'}{s.unavailable ? ` (${withData} with data)` : ''} · last synchronised {s.lastSyncAt ? istDateTime(s.lastSyncAt) : 'not available'}</p>
      </div>
      {s.unavailable ? <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800" role="status"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {s.unavailable} of {s.connectedEmployees} employee{s.connectedEmployees === 1 ? '' : 's'} {s.unavailable === 1 ? 'has' : 'have'} no synchronised Crocodial data yet: listed as "not available" and left out of the totals (never shown as zero).</p> : null}
      {s.anyStale ? <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800" role="status"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> Some of this data is more than 24 hours old (marked *). Sync the data for current figures.</p> : null}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Total outgoing calls" value={t.made} />
        <Stat label="Connected calls" value={t.connected} tone="ok" />
        <Stat label="Not connected" value={t.notConnected} tone={t.notConnected ? 'bad' : undefined} />
        <Stat label="Connection %" value={percent(t.connectRate)} hint="connected / outgoing" />
        <Stat label="Unique numbers called" value={t.uniqueNumbers} hint="each number once" />
        <Stat label="Total talk time" value={talkTime(t.talkSeconds)} hint="connected outgoing calls" />
        <Stat label="Follow-ups scheduled" value={t.followupsScheduled} hint="due in the period" />
        <Stat label="Follow-ups completed" value={t.followupsCompleted} tone="ok" />
        <Stat label="Follow-ups pending" value={t.followupsPending} tone={t.followupsPending ? 'warn' : undefined} />
        <Stat label="Overdue follow-ups" value={t.followupsOverdue} tone={t.followupsOverdue ? 'bad' : undefined} hint="as of now" />
      </div>
      {t.unknownStatus ? <p className="text-[11px] text-slate-500">{t.unknownStatus} outgoing call{t.unknownStatus === 1 ? ' has' : 's have'} no connected / not-connected status in Crocodial: counted in total outgoing calls only.</p> : null}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-xs" aria-label={`${s.departmentName} ${DIVISION_LABEL[s.division]} employees`} data-testid="croc-report-people">
          <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>{['Employee', 'Designation', 'Outgoing', 'Connected', 'Not connected', 'Connection %', 'Unique numbers', 'Talk time', 'Follow-ups scheduled', 'Completed', 'Pending'].map((h, i) => <th key={h} scope="col" className={`px-2.5 py-2 font-semibold ${i >= 2 ? 'whitespace-nowrap text-right' : ''}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {s.people.map(p => (
              <tr key={p.profileId} data-testid="croc-report-person">
                <td className="px-2.5 py-2 font-semibold text-slate-800">{p.name}{p.available && p.stale ? ' *' : ''}{p.teamName ? <span className="block text-[11px] font-normal text-slate-500">{p.teamName}</span> : null}</td>
                <td className="px-2.5 py-2">{roleLabel(p.designation)}{p.roleDetail ? <span className="block text-[11px] text-slate-500">{p.roleDetail}</span> : null}</td>
                {p.available && p.calls ? (
                  <>
                    <td className="px-2.5 py-2 text-right tabular-nums">{p.calls.made}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">{p.calls.connected}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">{p.calls.notConnected}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">{percent(p.calls.connectRate)}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">{p.calls.uniqueNumbers}</td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums">{talkTime(p.calls.talkSeconds)}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">{p.followups ? p.followups.scheduled : 'N/A'}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">{p.followups ? p.followups.completed : 'N/A'}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">{p.followups ? p.followups.pending : 'N/A'}</td>
                  </>
                ) : <td colSpan={9} className="px-2.5 py-2 italic text-amber-700">Not available: Crocodial data has not been read for this employee yet</td>}
              </tr>
            ))}
            <tr className="bg-slate-50 font-bold" data-testid="croc-report-total">
              <td className="px-2.5 py-2" colSpan={2}>{DIVISION_LABEL[s.division]} total · {withData} employee{withData === 1 ? '' : 's'} with data</td>
              <td className="px-2.5 py-2 text-right tabular-nums">{t.made}</td><td className="px-2.5 py-2 text-right tabular-nums">{t.connected}</td><td className="px-2.5 py-2 text-right tabular-nums">{t.notConnected}</td>
              <td className="px-2.5 py-2 text-right tabular-nums">{percent(t.connectRate)}</td><td className="px-2.5 py-2 text-right tabular-nums">{t.uniqueNumbers}</td>
              <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums">{talkTime(t.talkSeconds)}</td>
              <td className="px-2.5 py-2 text-right tabular-nums">{t.followupsScheduled}</td><td className="px-2.5 py-2 text-right tabular-nums">{t.followupsCompleted}</td><td className="px-2.5 py-2 text-right tabular-nums">{t.followupsPending}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
};

export const CrocodialReportPanel: React.FC<{
  /** the dashboard's own period (India calendar days) and its label ("Last 7 days", "Custom range") */
  from: string; to: string; presetLabel: string;
}> = ({ from, to, presetLabel }) => {
  const [options, setOptions] = useState<CrocReportOptions | null>(null);
  const [department, setDepartment] = useState('');
  const [division, setDivision] = useState<'' | CrocReportDivision>('');
  const [designation, setDesignation] = useState<'' | CrocReportDesignationFilter>('');
  const [profileId, setProfileId] = useState('');
  const [report, setReport] = useState<CrocReport | null>(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const latest = useLatestRequest();

  const filter: CrocReportFilter = useMemo(() => ({
    from, to, departmentId: department || undefined, division: division || undefined, designation: designation || undefined, profileId: profileId || undefined
  }), [from, to, department, division, designation, profileId]);

  useEffect(() => { crocReportApi.options().then(setOptions).catch(() => setOptions({ departments: [], employees: [] })); }, []);
  const loadReport = useCallback(() => {
    const current = latest();
    setError('');
    setReport(null);
    crocReportApi.preview(filter).then(r => { if (current()) setReport(r); }).catch(e => { if (current()) setError(errorMessage(e)); });
  }, [filter, latest]);
  // after a short pause, so changing two filters or a date does not ask twice
  useEffect(() => { const t = setTimeout(loadReport, 250); return () => clearTimeout(t); }, [loadReport]);

  const divisions = useMemo(() => {
    const set = new Set<CrocReportDivision>();
    for (const d of options?.departments ?? []) if (!department || d.id === department) d.divisions.forEach(x => set.add(x));
    return (['SALES', 'SUPPORT'] as const).filter(x => set.has(x));
  }, [options, department]);
  const employees = useMemo(() => (options?.employees ?? []).filter(e => (!department || e.departmentId === department) && (!division || e.division === division) && (!designation || e.role === designation)), [options, department, division, designation]);
  // a choice that the other filters no longer allow is dropped
  useEffect(() => { if (division && !divisions.includes(division)) setDivision(''); }, [division, divisions]);
  useEffect(() => { if (profileId && !employees.some(e => e.id === profileId)) setProfileId(''); }, [profileId, employees]);

  const sections = report?.sections ?? [];

  const exportPdf = async () => {
    setExporting(true);
    try {
      savePdf(await crocReportApi.exportPdf(filter));
      toast.success('The PDF report was downloaded.');
    } catch (e) { toast.error(errorMessage(e)); } finally { setExporting(false); }
  };

  return (
    <section className="space-y-3 rounded-xl border border-indigo-100 bg-white p-3" aria-label="Crocodial activity report" data-testid="croc-report-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Activity report</h2>
          <p className="text-xs text-slate-500">Period: <b className="text-slate-700">{periodText(from, to)}</b> ({presetLabel}; change it with the date buttons above). Sales and Support are reported separately.</p>
        </div>
        <button type="button" className={ui.btn.secondary} onClick={exportPdf} disabled={exporting || !report?.hasData} data-testid="croc-export-pdf"><FileDown className="h-4 w-4" aria-hidden /> {exporting ? 'Preparing…' : 'Export PDF'}</button>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="group" aria-label="Report filters">
        <label className="text-[11px] font-semibold text-slate-500">Department
          <select className={`${ui.select} mt-0.5`} value={department} onChange={e => setDepartment(e.target.value)}>
            <option value="">All my departments</option>
            {(options?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Division
          <select className={`${ui.select} mt-0.5`} value={division} onChange={e => setDivision(e.target.value as '' | CrocReportDivision)}>
            <option value="">Sales and Support</option>
            {divisions.map(d => <option key={d} value={d}>{DIVISION_LABEL[d]}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Designation
          <select className={`${ui.select} mt-0.5`} value={designation} onChange={e => setDesignation(e.target.value as '' | CrocReportDesignationFilter)}>
            <option value="">All designations</option>
            {DESIGNATIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Employee
          <select className={`${ui.select} mt-0.5`} value={profileId} onChange={e => setProfileId(e.target.value)}>
            <option value="">All employees</option>
            {employees.map(e => <option key={e.id} value={e.id}>{e.name} ({roleLabel(e.designation)})</option>)}
          </select>
        </label>
      </div>

      {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={loadReport}>Try again</button></p> : null}
      {!report && !error ? <p className="text-xs text-slate-500" role="status">Preparing the report…</p> : null}
      {report && !report.hasData ? <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-sm text-slate-500" data-testid="croc-report-empty">No connected employees match these filters, so there is nothing to export or send. (Employees appear once the administrator approves their Crocodial accounts.)</p> : null}
      {report?.sections.map(s => <SectionView key={`${s.departmentId}:${s.division}`} s={s} />)}

    </section>
  );
};
export default CrocodialReportPanel;
