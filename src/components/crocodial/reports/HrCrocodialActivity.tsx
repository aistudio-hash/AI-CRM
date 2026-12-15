import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PhoneCall, Search } from 'lucide-react';
import type { CrocReportDivision, CrocReportFilterChoices, CrocSubmittedReport, CrocSubmittedReportPage } from '../../../../shared/contracts';
import { crocReportApi } from '../../../lib/api/crocodialReports';
import { savePdf } from '../../../lib/api/designStudioWeekly';
import { errorMessage } from '../../../lib/api/client';
import { useLatestRequest } from '../../../lib/latestRequest';
import { toast } from '../../feedback/AppFeedback';
import { DIVISION_LABEL, dayText, periodText } from './format';
import { HrEmployeeActivity } from './HrEmployeeActivity';
import { ReportPdfDialog } from './ReportPdfDialog';
import { SubmittedReportsTable } from './SubmittedReportsTable';
import { ui } from '../ui';

/**
 * HR > Crocodial Activity (migration 20270502000100): the Crocodial activity reports Operations Heads and Department Heads sent to HR, as PDFs kept
 * in private storage. HR opens them here (inside the CRM) or downloads them, filters by department, side (Sales / Support), who sent it and the
 * reporting period, and searches the history. Which reports a person sees is decided by the database: central HR and the Managing Director see
 * every department's, a Department HR only their own department's. Sales and Support are shown in separate sections, and within each, by department.
 */
const PAGE_SIZE = 50;

const Section: React.FC<{ division: CrocReportDivision; items: CrocSubmittedReport[]; onView: (r: CrocSubmittedReport) => void; onDownload: (r: CrocSubmittedReport) => void; busyId: string | null }> = ({ division, items, onView, onDownload, busyId }) => {
  // within a side: one group per department
  const groups = useMemo(() => {
    const m = new Map<string, CrocSubmittedReport[]>();
    for (const r of items) m.set(r.department, [...(m.get(r.department) ?? []), r]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [items]);
  return (
    <section className="space-y-2" aria-label={`${DIVISION_LABEL[division]} reports`} data-testid={`croc-reports-${division.toLowerCase()}`}>
      <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
        {DIVISION_LABEL[division]} reports <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{items.length}</span>
      </h2>
      {items.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-4 text-xs text-slate-500">No {DIVISION_LABEL[division]} reports match these filters.</p> : null}
      {groups.map(([dept, rows]) => (
        <div key={dept} className="space-y-1">
          <h3 className="text-xs font-semibold text-slate-600">{dept}</h3>
          <SubmittedReportsTable items={rows} onView={onView} onDownload={onDownload} busyId={busyId} label={`${dept} ${DIVISION_LABEL[division]} reports`} />
        </div>
      ))}
    </section>
  );
};

/** The reports Operations / Department Heads sent before HR had direct access: kept, searchable and downloadable, as history. */
const SentReports: React.FC = () => {
  const [choices, setChoices] = useState<CrocReportFilterChoices | null>(null);
  const [data, setData] = useState<CrocSubmittedReportPage | null>(null);
  const [error, setError] = useState('');
  const [department, setDepartment] = useState('');
  const [division, setDivision] = useState<'' | CrocReportDivision>('');
  const [submittedBy, setSubmittedBy] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<CrocSubmittedReport | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const latest = useLatestRequest();

  // search as you type, after a short pause
  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const load = useCallback(() => {
    const current = latest();
    setError('');
    crocReportApi.list({ departmentId: department || undefined, division: division || undefined, submittedBy: submittedBy || undefined, from: from || undefined, to: to || undefined, q: q || undefined, page, pageSize: PAGE_SIZE })
      .then(r => { if (current()) setData(r); })
      .catch(e => { if (current()) setError(errorMessage(e)); });
  }, [department, division, submittedBy, from, to, q, page, latest]);
  useEffect(load, [load]);
  useEffect(() => { crocReportApi.filters().then(setChoices).catch(() => setChoices({ departments: [], submitters: [] })); }, []);

  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const download = async (r: CrocSubmittedReport) => {
    setBusyId(r.id);
    try { savePdf(await crocReportApi.file(r.id, 'DOWNLOAD')); } catch (e) { toast.error(errorMessage(e)); } finally { setBusyId(null); }
  };
  const items = data?.items ?? [];
  const sales = items.filter(r => r.division === 'SALES');
  const support = items.filter(r => r.division === 'SUPPORT');
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = !!(department || division || submittedBy || from || to || q);

  return (
    <section aria-label="Sent reports" className="space-y-4" data-testid="hr-crocodial-activity">
      <p className="text-xs text-slate-500">Reports sent by Operations Heads and Department Heads before HR could read the activity directly. They stay here as history.</p>

      <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-6" role="search" aria-label="Filter reports">
        <label className="text-[11px] font-semibold text-slate-500">Department
          <select className={`${ui.select} mt-0.5`} value={department} onChange={e => change(setDepartment)(e.target.value)}>
            <option value="">All departments</option>
            {(choices?.departments ?? []).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Division
          <select className={`${ui.select} mt-0.5`} value={division} onChange={e => change(setDivision)(e.target.value as '' | CrocReportDivision)}>
            <option value="">Sales and Support</option>
            <option value="SALES">Sales</option>
            <option value="SUPPORT">Support</option>
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Submitted by
          <select className={`${ui.select} mt-0.5`} value={submittedBy} onChange={e => change(setSubmittedBy)(e.target.value)}>
            <option value="">Everyone</option>
            {(choices?.submitters ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Reporting period from
          <input type="date" className={`${ui.input} mt-0.5`} value={from} max={to || undefined} onChange={e => change(setFrom)(e.target.value)} />
        </label>
        <label className="text-[11px] font-semibold text-slate-500">to
          <input type="date" className={`${ui.input} mt-0.5`} value={to} min={from || undefined} onChange={e => change(setTo)(e.target.value)} />
        </label>
        <label className="text-[11px] font-semibold text-slate-500">Search
          <span className="relative mt-0.5 block">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
            <input type="search" className={`${ui.input} pl-8`} placeholder="Department, sender, period…" value={search} onChange={e => setSearch(e.target.value)} />
          </span>
        </label>
      </div>
      {filtered ? (
        <button type="button" className={ui.btn.ghostSm} onClick={() => { setDepartment(''); setDivision(''); setSubmittedBy(''); setFrom(''); setTo(''); setSearch(''); setQ(''); setPage(1); }}>Clear filters</button>
      ) : null}

      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
      {!data && !error ? <p className="text-xs text-slate-500" role="status">Loading…</p> : null}
      {data && data.total === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="croc-reports-empty">
          {filtered ? 'No reports match these filters.' : 'No Crocodial activity reports have been submitted yet. They appear here as soon as an Operations Head or Department Head sends one.'}
        </p>
      ) : null}
      {data && data.total > 0 ? (
        <>
          <p className="text-xs text-slate-500" data-testid="croc-reports-count">{data.total} report{data.total === 1 ? '' : 's'}{from || to ? ` · reporting period ${from ? dayText(from) : 'any'} to ${to ? dayText(to) : 'any'}` : ''}</p>
          {division !== 'SUPPORT' ? <Section division="SALES" items={sales} onView={setOpen} onDownload={download} busyId={busyId} /> : null}
          {division !== 'SALES' ? <Section division="SUPPORT" items={support} onView={setOpen} onDownload={download} busyId={busyId} /> : null}
          {pages > 1 ? (
            <div className="flex items-center justify-between text-xs text-slate-600">
              <button type="button" className={ui.btn.secondarySm} disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Previous</button>
              <span>Page {page} of {pages}</span>
              <button type="button" className={ui.btn.secondarySm} disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
            </div>
          ) : null}
        </>
      ) : null}
      {open ? <ReportPdfDialog id={open.id} title={`${open.department} · ${DIVISION_LABEL[open.division]} · ${periodText(open.periodStart, open.periodEnd)}`} onClose={() => setOpen(null)} /> : null}
    </section>
  );
};

/**
 * HR > Crocodial Activity. HR reads the activity of the people in its scope directly (no report has to be sent); the reports sent earlier stay as an archive.
 */
export const HrCrocodialActivity: React.FC = () => {
  const [tab, setTab] = useState<'activity' | 'archive'>('activity');
  const TABS = [{ id: 'activity' as const, label: 'Employee activity' }, { id: 'archive' as const, label: 'Sent reports (archive)' }];
  return (
    <section aria-label="Crocodial Activity" className="space-y-4" data-testid="hr-crocodial">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-extrabold text-slate-900"><PhoneCall className="h-5 w-5 text-indigo-600" aria-hidden /> Crocodial Activity</h1>
        <p className="text-sm text-slate-500">Calling activity from Crocodial (read-only), by department. Times are India time.</p>
      </div>
      <div className="flex gap-1 border-b border-slate-200" role="tablist" aria-label="Crocodial Activity">
        {TABS.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-xs font-semibold ${tab === t.id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{t.label}</button>
        ))}
      </div>
      {tab === 'activity' ? <HrEmployeeActivity /> : <SentReports />}
    </section>
  );
};
export default HrCrocodialActivity;
