import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  SalesPipelineOverview,
  SalesPipelineReport,
  SalesReportActivity,
  SalesReportConversion,
  SalesReportFollowUps,
  SalesReportImports,
  SalesReportLost,
  SalesReportPackages,
  SalesReportServices,
  SalesReportSources
} from '../../../../shared/contracts';
import { ApiError, errorMessage } from '../../../lib/api/client';
import { pipelineApi } from '../../../lib/api/endpoints';
import { fmtDate, fmtDateTime } from '../../payments/PaymentBits';
import { PhoneFold } from '../../common/PhoneFold';
import { btn, Card, ErrorBanner, LEAD_SOURCES, money, selectCls, Spinner, useServiceCatalog } from './shared';

type ReportId = 'activity' | 'conversion-employee' | 'conversion-department' | 'conversion-ceo' | 'services' | 'packages' | 'follow-ups' | 'lost-reasons' | 'sources' | 'imports';
const REPORTS: { id: ReportId; label: string }[] = [
  { id: 'conversion-employee', label: 'Employee-wise conversion' },
  { id: 'activity', label: 'Work done' },
  { id: 'conversion-department', label: 'Department-wise conversion' },
  { id: 'conversion-ceo', label: 'CEO-wise pipeline' },
  { id: 'services', label: 'Service-wise interest' },
  { id: 'packages', label: 'Package-wise sales' },
  { id: 'follow-ups', label: 'Follow-up completion' },
  { id: 'lost-reasons', label: 'Lost reasons' },
  { id: 'sources', label: 'Lead sources' },
  { id: 'imports', label: 'Sheets imports' }
];
/** What a report says about itself, so nobody reads a number differently from what it counts. */
const HINTS: Record<ReportId, string> = {
  'conversion-employee': 'Leads per employee. Conversion is won of all leads; win rate is won of the decided ones (won and lost).',
  activity: 'What each employee did in the period, on the day it was done; this month when no dates are chosen. Calls are the answered ones: from Crocodial, or from the contact history for a person without Crocodial. Demos counts the ones booked in the period, Demos done the ones held, for who booked and who gave them. Revenue is what Accounts verified. Work two people share counts for both, and once in the totals.',
  'conversion-department': 'The same, per department.',
  'conversion-ceo': 'Per CEO, over the departments each supervises. A department with several CEOs counts under each; the totals count every lead once.',
  services: 'Leads that show interest in each service, by what Sales saved: Interested or Quoted, and how many of those leads are won or lost.',
  packages: 'Per package: the leads, the quoted ones and the won ones, with the value (price x quantity) quoted and sold.',
  'follow-ups': 'Every follow-up planned on a lead. Completed: a result was written, reached or not. Missed: its time passed with no result and the lead is still open. Closed: cancelled, or the lead was won or lost since.',
  'lost-reasons': 'Why leads were lost, from the reason chosen when the lead moved to Lost.',
  sources: 'Where the leads came from, and what became of them.',
  imports: 'Leads uploaded from Google Sheets, with a department key or from an employee\'s own sheet: one row per upload, newest first.'
};
const RESTRICTED: Partial<Record<ReportId, string>> = {
  'conversion-ceo': 'CEO-wise reporting is for the Managing Director.',
  imports: 'The Google Sheets import history is for the Managing Director and Department Heads.'
};

interface Filters {
  departmentId: string;
  ownerId: string;
  source: string;
  serviceCode: string;
  createdFrom: string;
  createdTo: string;
  followUpFrom: string;
  followUpTo: string;
}
const NO_FILTERS: Filters = { departmentId: '', ownerId: '', source: '', serviceCode: '', createdFrom: '', createdTo: '', followUpFrom: '', followUpTo: '' };
/** The filters a report shows are the filters it sends and counts: one that is hidden on this report (set on another) is neither sent nor counted. */
const SHOWN: Record<'activity' | 'imports' | 'followUps' | 'other', (keyof Filters)[]> = {
  activity: ['departmentId', 'ownerId', 'createdFrom', 'createdTo'],
  imports: ['departmentId', 'createdFrom', 'createdTo'],
  followUps: ['departmentId', 'ownerId', 'source', 'serviceCode', 'createdFrom', 'createdTo', 'followUpFrom', 'followUpTo'],
  other: ['departmentId', 'ownerId', 'source', 'serviceCode', 'createdFrom', 'createdTo']
};
const toParams = (f: Filters, report: ReportId): Record<string, string> => {
  const shown = SHOWN[report === 'imports' || report === 'activity' ? report : report === 'follow-ups' ? 'followUps' : 'other'];
  return Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== '' && shown.includes(k as keyof Filters)));
};

const pct = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${v}%`);
const num = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : String(v));

const Stat: React.FC<{ label: string; value: string | number; testId: string }> = ({ label, value, testId }) => (
  <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5" data-testid={testId}>
    <p className="text-[11px] font-semibold text-slate-500">{label}</p>
    <p className="mt-0.5 text-xl font-bold text-slate-900">{value}</p>
  </div>
);

interface Col {
  label: string;
  right?: boolean;
}
/** A plain table that scrolls sideways on a phone. */
const DataTable: React.FC<{ columns: Col[]; rows: React.ReactNode[][]; empty: string; testId: string }> = ({ columns, rows, empty, testId }) => {
  if (rows.length === 0) return <p className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-xs text-slate-500" data-testid={`${testId}-empty`}>{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white" data-testid={testId}>
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            {columns.map(c => <th key={c.label} scope="col" className={`px-3 py-2 ${c.right ? 'text-right' : 'text-left'}`}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => (
            <tr key={i} data-testid={`${testId}-row`}>
              {r.map((cell, j) => <td key={j} className={`px-3 py-2 ${columns[j]?.right ? 'text-right tabular-nums text-slate-700' : 'text-left font-medium text-slate-900'}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const ConversionView: React.FC<{ data: SalesReportConversion; first: string }> = ({ data, first }) => (
  <>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      <Stat label="Leads" value={data.totals.total} testId="rep-total" />
      <Stat label="Open" value={data.totals.open} testId="rep-open" />
      <Stat label="Won" value={data.totals.won} testId="rep-won" />
      <Stat label="Lost" value={data.totals.lost} testId="rep-lost" />
      <Stat label="Conversion" value={pct(data.totals.conversionPct)} testId="rep-conversion" />
      <Stat label="Win rate" value={pct(data.totals.winRatePct)} testId="rep-winrate" />
      <Stat label="Won value" value={money(data.totals.wonAmount)} testId="rep-wonvalue" />
    </div>
    <DataTable testId="report-table" empty="No leads for these filters."
      columns={[{ label: first }, { label: 'Leads', right: true }, { label: 'Open', right: true }, { label: 'Won', right: true }, { label: 'Lost', right: true }, { label: 'Conversion', right: true }, { label: 'Win rate', right: true }, { label: 'Won value', right: true }]}
      rows={data.rows.map(r => [
        <span key="n">{r.name}{r.departments && r.departments.length > 0 && <span className="block text-[11px] font-normal text-slate-500">{r.departments.join(', ')}</span>}</span>,
        r.total, r.open, r.won, r.lost, pct(r.conversionPct), pct(r.winRatePct), money(r.wonAmount)
      ])} />
  </>
);

const ActivityView: React.FC<{ data: SalesReportActivity }> = ({ data }) => (
  <>
    <p className="text-xs font-semibold text-slate-600" data-testid="rep-period">{fmtDate(data.from)} to {fmtDate(data.to)}</p>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
      <Stat label="Leads uploaded" value={data.totals.uploaded} testId="rep-uploaded" />
      <Stat label="Leads assigned" value={data.totals.assigned} testId="rep-assigned" />
      <Stat label="Leads contacted" value={data.totals.contacted} testId="rep-contacted" />
      <Stat label="Calls completed" value={data.totals.calls} testId="rep-calls" />
      <Stat label="Products pitched" value={data.totals.pitched} testId="rep-pitched" />
      <Stat label="Demos scheduled" value={data.totals.demosScheduled} testId="rep-demos" />
      <Stat label="Demos completed" value={data.totals.demosCompleted} testId="rep-demos-done" />
      <Stat label="Quotations" value={data.totals.quotations} testId="rep-quotations" />
      <Stat label="Won" value={data.totals.won} testId="rep-won" />
      <Stat label="Lost" value={data.totals.lost} testId="rep-lost" />
      <Stat label="Revenue" value={money(data.totals.revenue)} testId="rep-revenue" />
    </div>
    <DataTable testId="report-table" empty="No Sales employees for these filters."
      columns={[{ label: 'Employee' }, ...['Uploaded', 'Assigned', 'Contacted', 'Calls', 'Pitched', 'Demos', 'Demos done', 'Quotations', 'Won', 'Lost', 'Conversion', 'Revenue'].map(label => ({ label, right: true }))]}
      rows={data.rows.map(r => [
        <span key="n">{r.name}{r.team && <span className="block text-[11px] font-normal text-slate-500">{r.team}</span>}</span>,
        r.uploaded, r.assigned, r.contacted, r.calls, r.pitched, r.demosScheduled, r.demosCompleted, r.quotations, r.won, r.lost, pct(r.conversionPct), money(r.revenue)
      ])} />
  </>
);

const ServicesView: React.FC<{ data: SalesReportServices }> = ({ data }) => (
  <>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat label="Leads with an interest" value={data.leadsWithInterest} testId="rep-total" /></div>
    <DataTable testId="report-table" empty="No service interest for these filters."
      columns={[{ label: 'Service' }, { label: 'Leads', right: true }, { label: 'Interested', right: true }, { label: 'Quoted', right: true }, { label: 'Won', right: true }, { label: 'Lost', right: true }, { label: 'Conversion', right: true }]}
      rows={data.rows.map(r => [r.name, r.leads, r.interested, r.quoted, r.won, r.lost, pct(r.conversionPct)])} />
  </>
);

const PackagesView: React.FC<{ data: SalesReportPackages }> = ({ data }) => (
  <DataTable testId="report-table" empty="No package interest for these filters."
    columns={[{ label: 'Service' }, { label: 'Package' }, { label: 'Leads', right: true }, { label: 'Quoted', right: true }, { label: 'Won leads', right: true }, { label: 'Quoted value', right: true }, { label: 'Sold value', right: true }]}
    rows={data.rows.map(r => [r.serviceName, r.packageName, r.leads, r.quoted, r.wonLeads, money(r.quotedValue), money(r.wonValue)])} />
);

const FollowUpsView: React.FC<{ data: SalesReportFollowUps }> = ({ data }) => (
  <>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Stat label="Planned" value={data.totals.planned} testId="rep-planned" />
      <Stat label="Completed" value={data.totals.completed} testId="rep-completed" />
      <Stat label="Missed" value={data.totals.missed} testId="rep-missed" />
      <Stat label="Upcoming" value={data.totals.upcoming} testId="rep-upcoming" />
      <Stat label="Closed" value={data.totals.closed} testId="rep-closed" />
      <Stat label="Completion" value={pct(data.totals.completionPct)} testId="rep-completion" />
    </div>
    <DataTable testId="report-table" empty="No follow-ups for these filters."
      columns={[{ label: 'Employee' }, { label: 'Planned', right: true }, { label: 'Completed', right: true }, { label: 'Missed', right: true }, { label: 'Upcoming', right: true }, { label: 'Closed', right: true }, { label: 'Completion', right: true }]}
      rows={data.rows.map(r => [r.name, r.planned, r.completed, r.missed, r.upcoming, r.closed, pct(r.completionPct)])} />
  </>
);

const LostView: React.FC<{ data: SalesReportLost }> = ({ data }) => (
  <>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Stat label="Lost leads" value={data.total} testId="rep-total" /></div>
    <DataTable testId="report-table" empty="No lost leads for these filters."
      columns={[{ label: 'Reason' }, { label: 'Leads', right: true }, { label: 'Share', right: true }]}
      rows={data.rows.map(r => [r.label, r.count, pct(r.pct)])} />
  </>
);

const SourcesView: React.FC<{ data: SalesReportSources }> = ({ data }) => (
  <DataTable testId="report-table" empty="No leads for these filters."
    columns={[{ label: 'Source' }, { label: 'Leads', right: true }, { label: 'Open', right: true }, { label: 'Won', right: true }, { label: 'Lost', right: true }, { label: 'Conversion', right: true }, { label: 'Win rate', right: true }, { label: 'Won value', right: true }]}
    rows={data.rows.map(r => [r.source, r.total, r.open, r.won, r.lost, pct(r.conversionPct), pct(r.winRatePct), money(r.wonAmount)])} />
);

const ImportsView: React.FC<{ data: SalesReportImports }> = ({ data }) => (
  <>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Stat label="Imports" value={data.totals.imports} testId="rep-imports" />
      <Stat label="Rows" value={data.totals.rows} testId="rep-rows" />
      <Stat label="Leads created" value={data.totals.created} testId="rep-created" />
      <Stat label="Duplicates" value={data.totals.duplicates} testId="rep-duplicates" />
      <Stat label="Invalid" value={data.totals.invalid} testId="rep-invalid" />
      <Stat label="Failed" value={data.totals.failed} testId="rep-failed" />
    </div>
    <DataTable testId="report-table" empty="No Google Sheets imports for these filters."
      columns={[{ label: 'When' }, { label: 'File' }, { label: 'Uploaded with' }, { label: 'Department' }, { label: 'Rows', right: true }, { label: 'Created', right: true }, { label: 'Duplicates', right: true }, { label: 'Invalid', right: true }, { label: 'Failed', right: true }]}
      rows={data.rows.map(r => [fmtDateTime(r.createdAt), r.fileName, r.integration ?? '—', r.department ?? '—', r.totalRows, r.created, r.duplicates, r.invalid, r.failed])} />
    {data.totals.imports > data.rows.length && <p className="text-[11px] text-slate-500">The newest {data.rows.length} of {data.totals.imports} imports are listed; the numbers above cover all of them.</p>}
  </>
);

const body = (id: ReportId, d: SalesPipelineReport): React.ReactNode => {
  switch (d.report) {
    case 'ACTIVITY': return <ActivityView data={d} />;
    case 'CONVERSION_EMPLOYEE':
    case 'CONVERSION_DEPARTMENT':
    case 'CONVERSION_CEO':
      return <ConversionView data={d} first={id === 'conversion-department' ? 'Department' : id === 'conversion-ceo' ? 'CEO' : 'Employee'} />;
    case 'SERVICES': return <ServicesView data={d} />;
    case 'PACKAGES': return <PackagesView data={d} />;
    case 'FOLLOW_UPS': return <FollowUpsView data={d} />;
    case 'LOST': return <LostView data={d} />;
    case 'SOURCES': return <SourcesView data={d} />;
    case 'IMPORTS': return <ImportsView data={d} />;
    default: return null;
  }
};

/**
 * "Reports" (Sales pipeline, Phase 4b): the work done, conversion per employee, department and CEO, service and package interest, follow-up completion, lost reasons,
 * lead sources and the Google Sheets import history. The database applies the caller's scope to every report (a role that may not see one gets
 * `restricted` and no rows); nothing here decides who sees what. An older database (migration 20270606000100 not run yet) shows a note.
 */
export const SalesReports: React.FC<{ /** The reports are about one department (the Managing Director's Wabastore Sales page): the department filter is fixed. */ departmentId?: string }> = ({ departmentId }) => {
  const [report, setReport] = useState<ReportId>('conversion-employee');
  const fixed: Filters = { ...NO_FILTERS, departmentId: departmentId ?? '' };
  const [f, setF] = useState<Filters>(fixed);
  const set = (patch: Partial<Filters>) => setF(x => ({ ...x, ...patch }));
  const params = useMemo(() => toParams(f, report), [f, report]);
  const key = JSON.stringify(params);
  const active = Object.keys(params).filter(k => !(k === 'departmentId' && departmentId)).length;
  const [base, setBase] = useState<SalesPipelineOverview | null>(null);
  const [data, setData] = useState<SalesPipelineReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const { items: services } = useServiceCatalog();
  const seq = useRef(0);

  // the options of the department and employee filters: what the caller may see
  useEffect(() => {
    pipelineApi.boardOverview(departmentId ? { departmentId } : {}).then(setBase).catch(() => setBase(null));
  }, [departmentId]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setBusy(true);
    setError(null);
    try {
      const r = await pipelineApi.salesReport(report, params);
      if (mine === seq.current) setData(r);
    } catch (e) {
      if (mine !== seq.current) return;
      if (e instanceof ApiError && e.status === 404) setHidden(true);
      else if (e instanceof ApiError && e.status === 503) setNeedsUpdate(true);
      // a database from before 20270713000100 does not know this report; it answers the others
      else if (report === 'activity' && e instanceof ApiError && e.status === 422 && /one of the reports/.test(e.message)) setError('This report needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.');
      else setError(errorMessage(e));
    } finally {
      if (mine === seq.current) setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, key]);
  useEffect(() => {
    void load();
  }, [load]);

  if (hidden) return null;
  if (needsUpdate) {
    return (
      <Card className="p-5">
        <h2 className="text-sm font-bold text-slate-900">Pipeline reports</h2>
        <p className="mt-2 text-xs text-slate-500" data-testid="reports-needs-update">These reports need a database update that has not been applied yet. Ask an administrator to run the latest migrations.</p>
      </Card>
    );
  }

  const employees = base?.byEmployee ?? [];
  const departments = base?.byDepartment ?? [];
  const isImports = report === 'imports';
  const isWork = report === 'activity';
  const restricted = !!data?.restricted;

  return (
    <div className="space-y-4" data-testid="sales-reports">
      <Card className="p-3">
        <div role="tablist" aria-label="Report" className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-0.5">
          {REPORTS.map(r => (
            <button key={r.id} type="button" role="tab" aria-selected={report === r.id} data-testid={`report-tab-${r.id}`}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold ${report === r.id ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
              onClick={() => { setData(null); setReport(r.id); }}>
              {r.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-slate-500" data-testid="report-hint">{HINTS[report]}</p>
        <div className="mt-2">
          <PhoneFold label="filters" testId="report-filters">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {!departmentId && departments.length > 1 && (
                <select aria-label="Filter by department" className={selectCls} value={f.departmentId} onChange={e => set({ departmentId: e.target.value })}>
                  <option value="">All departments</option>
                  {departments.map(d => <option key={d.departmentId} value={d.departmentId}>{d.name}</option>)}
                </select>
              )}
              {!isImports && employees.length > 1 && (
                <select aria-label="Filter by employee" className={selectCls} value={f.ownerId} onChange={e => set({ ownerId: e.target.value })}>
                  <option value="">All employees</option>
                  {employees.filter(e => e.ownerId).map(e => <option key={e.ownerId as string} value={e.ownerId as string}>{e.fullName ?? 'Unknown'}</option>)}
                </select>
              )}
              {!isImports && !isWork && (
                <select aria-label="Filter by source" className={selectCls} value={f.source} onChange={e => set({ source: e.target.value })}>
                  <option value="">All sources</option>
                  {LEAD_SOURCES.map(s => <option key={s}>{s}</option>)}
                </select>
              )}
              {!isImports && !isWork && (
                <select aria-label="Filter by service" className={selectCls} value={f.serviceCode} onChange={e => set({ serviceCode: e.target.value })}>
                  <option value="">All services</option>
                  {[...new Set(services.map(s => s.category))].map(cat => (
                    <optgroup key={cat} label={cat}>
                      {services.filter(s => s.category === cat).map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              )}
              <label className="text-[11px] font-semibold text-slate-500">{isWork ? 'From' : isImports ? 'Imported from' : 'Created from'}
                <input type="date" aria-label={isWork ? 'From' : 'Created from'} className={`${selectCls} w-full mt-0.5`} value={f.createdFrom} onChange={e => set({ createdFrom: e.target.value })} />
              </label>
              <label className="text-[11px] font-semibold text-slate-500">{isWork ? 'To' : isImports ? 'Imported to' : 'Created to'}
                <input type="date" aria-label={isWork ? 'To' : 'Created to'} className={`${selectCls} w-full mt-0.5`} value={f.createdTo} onChange={e => set({ createdTo: e.target.value })} />
              </label>
              {report === 'follow-ups' && (
                <>
                  <label className="text-[11px] font-semibold text-slate-500">Follow-up date from
                    <input type="date" aria-label="Follow-up from" className={`${selectCls} w-full mt-0.5`} value={f.followUpFrom} onChange={e => set({ followUpFrom: e.target.value })} />
                  </label>
                  <label className="text-[11px] font-semibold text-slate-500">Follow-up date to
                    <input type="date" aria-label="Follow-up to" className={`${selectCls} w-full mt-0.5`} value={f.followUpTo} onChange={e => set({ followUpTo: e.target.value })} />
                  </label>
                </>
              )}
            </div>
          </PhoneFold>
        </div>
        {active > 0 && (
          <div className="mt-2 flex justify-end">
            <button type="button" className={btn.secondary} onClick={() => setF(fixed)}>Clear {active} filter{active === 1 ? '' : 's'}</button>
          </div>
        )}
      </Card>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error && <Spinner label="Loading the report…" />}
      {data && restricted && <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-600" data-testid="report-restricted">{RESTRICTED[report] ?? 'This report is not available for your role.'}</p>}
      {data && !restricted && <div className={`space-y-3 ${busy ? 'opacity-60' : ''}`} aria-busy={busy}>{body(report, data)}</div>}
    </div>
  );
};
