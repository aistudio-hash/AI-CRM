import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileDown, Search, X } from 'lucide-react';
import type { BaDemoReports, PerfOptions } from '../../../shared/contracts';
import { lengthText } from '../../../shared/baDemoReport';
import { formatPerf } from '../../../shared/performanceMetrics';
import type { DemoReportGroup } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi, type DemoReportsFilter } from '../../lib/api/demoNotes';
import { savePdf } from '../../lib/api/designStudioWeekly';
import { perfApi } from '../../lib/api/employeePerformance';
import { useLatestRequest } from '../../lib/latestRequest';
import { ui } from '../crocodial/ui';
import { toast } from '../feedback/AppFeedback';
import { DemoDays, DemoFigures, useDemoPeriod, useDemoRefresh } from '../reports/DemoMeetingSummaries';

/**
 * HR > Reports > Business Associate Demo Reports (20270612000100): every Business Associate's demos with their meeting notes, live. Nobody has to submit
 * anything: new notes and corrections are here as soon as they are in the CRM. Whose demos are listed is decided by the database (as Employee Performance).
 */
const PAGE = 50, PEOPLE = 8;
const fieldCls = 'text-[11px] font-semibold text-slate-500';

export const HrBaDemoReports: React.FC = () => {
  const { from, to, valid, picker } = useDemoPeriod('day');
  const [department, setDepartment] = useState('');
  const [associate, setAssociate] = useState('');
  const [typed, setTyped] = useState('');
  const [client, setClient] = useState('');
  const [options, setOptions] = useState<PerfOptions>({ departments: [], employees: [] });
  const [data, setData] = useState<BaDemoReports | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [everyone, setEveryone] = useState(false);
  const [group, setGroup] = useState<DemoReportGroup>('ASSOCIATE');
  const [busy, setBusy] = useState(false);
  const latest = useLatestRequest();

  useEffect(() => { perfApi.options().then(setOptions, () => undefined); }, []);
  useEffect(() => { const t = setTimeout(() => setClient(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);
  const associates = useMemo(() => options.employees.filter(e => e.designation === 'BUSINESS_ASSOCIATE'), [options]);
  const departments = useMemo(() => options.departments.filter(d => associates.some(a => a.departmentId === d.id)), [options, associates]);
  const people = associates.filter(a => !department || a.departmentId === department);

  const filter: DemoReportsFilter = useMemo(() => ({ from, to, departmentId: department || undefined, associateId: associate || undefined, client: client || undefined }), [from, to, department, associate, client]);
  const load = useCallback((keep = 0) => {
    if (!valid) return;
    const current = latest();
    demoNotesApi.reports({ ...filter, limit: Math.min(100, Math.max(PAGE, keep)) }).then(r => { if (current()) { setData(r); setError(''); } }, e => { if (current()) setError(errorMessage(e)); });
  }, [filter, valid, latest]);
  useEffect(() => { setData(null); setError(''); setEveryone(false); load(); }, [load]);
  useDemoRefresh(() => load(data?.items.length), data?.items);

  const next = async () => {
    if (!data) return;
    const current = latest();
    setMore(true);
    // the figures are those of the whole period: they came with the first page
    try { const r = await demoNotesApi.reports({ ...filter, limit: PAGE, offset: data.items.length }); if (current()) setData({ ...data, total: r.total, items: [...data.items, ...r.items] }); }
    catch (e) { toast.error(errorMessage(e)); } finally { setMore(false); }
  };
  const download = async () => { setBusy(true); try { savePdf(await demoNotesApi.reportsPdf(filter, group)); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); } };

  const ranked = useMemo(() => [...(data?.associates ?? [])].sort((a, b) => b.summary.demosConducted - a.summary.demosConducted || b.summary.demosScheduled - a.summary.demosScheduled || a.name.localeCompare(b.name)), [data]);
  const shown = everyone ? ranked : ranked.slice(0, PEOPLE);
  const chosen = associate ? data?.associates[0] : undefined;
  return (
    <div className="space-y-3" data-testid="hr-ba-demo-reports">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Business Associate Demo Reports</h1>
          <p className="text-xs text-slate-500">Every demo with its meeting notes, updated automatically. All times are India time.</p>
        </div>
        <div className="flex w-full items-end gap-2 sm:w-auto">
          <label className={`${fieldCls} block min-w-0 flex-1`}>PDF arranged by
            <select className={`${ui.select} mt-0.5 block sm:!w-52`} value={group} onChange={e => setGroup(e.target.value as DemoReportGroup)}>
              <option value="ASSOCIATE">{associate ? 'Individual report' : 'Business Associate'}</option><option value="DATE">Date</option><option value="CLIENT">Client</option><option value="TEAM">Team</option><option value="DEPARTMENT">Department</option>
            </select>
          </label>
          <button type="button" className={ui.btn.secondary} disabled={busy || !data?.total} onClick={() => void download()}><FileDown className="h-4 w-4" aria-hidden="true" /> {busy ? 'Preparing...' : 'Download PDF'}</button>
        </div>
      </div>
      {picker}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="search" aria-label="Filter demo reports">
        <label className={fieldCls}>Department
          <select className={`${ui.select} mt-0.5`} value={department} onChange={e => { setDepartment(e.target.value); setAssociate(''); }}>
            <option value="">All departments</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className={fieldCls}>Business Associate
          <select className={`${ui.select} mt-0.5`} value={associate} onChange={e => setAssociate(e.target.value)}>
            <option value="">All Business Associates</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className={fieldCls}>Client or company
          <span className="relative mt-0.5 block"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input type="search" className={`${ui.input} pl-8`} value={typed} maxLength={100} placeholder="Search a client" onChange={e => setTyped(e.target.value)} /></span>
        </label>
      </div>

      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{error} <button type="button" className="font-semibold underline" onClick={() => load()}>Try again</button></p> : null}
      {valid && !data && !error ? <p className="text-sm text-slate-500" role="status">Loading the demos...</p> : null}
      {data ? (
        <>
          {chosen ? (
            <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600"><span className="text-base font-bold text-slate-900">{chosen.name}</span> {[chosen.teamName, chosen.departmentName].filter(Boolean).join(' · ')}
              <button type="button" className={ui.btn.ghostSm} onClick={() => setAssociate('')}><X className="h-3.5 w-3.5" aria-hidden="true" /> All Business Associates</button></p>
          ) : null}
          <DemoFigures figures={data.totals} note={data.clientOnly ? 'Demos with this client only.' : data.withoutCalls ? `Calls could not be read for ${data.withoutCalls} of ${data.associates.length} (no Crocodial connection).` : undefined} />
          {!associate && ranked.length > 1 ? (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-sm" aria-label="Business Associates">
                <thead className="bg-slate-50 text-xs text-slate-500"><tr><th scope="col" className="px-3 py-2 font-semibold sm:px-4">Business Associate</th><th scope="col" className="px-2 py-2 text-right font-semibold">Demos</th><th scope="col" className="px-3 py-2 text-right font-semibold">Duration</th>
                  {data.clientOnly ? null : <><th scope="col" className="hidden px-3 py-2 text-right font-semibold sm:table-cell">Proposals</th><th scope="col" className="hidden px-3 py-2 text-right font-semibold sm:table-cell sm:pr-4">Received</th></>}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map(a => (
                    <tr key={a.id} data-testid="hr-ba-row">
                      <td className="px-3 py-1.5 sm:px-4"><button type="button" className={`${ui.btn.link} text-left`} onClick={() => setAssociate(a.id)}>{a.name}</button><span className="block text-xs text-slate-500">{[a.teamName, department ? null : a.departmentName].filter(Boolean).join(' · ')}</span></td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{a.summary.demosConducted} <span className="text-slate-400">of {a.summary.demosScheduled}</span></td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{lengthText(a.summary.durationSeconds)}</td>
                      {data.clientOnly ? null : <><td className="hidden px-3 py-1.5 text-right tabular-nums sm:table-cell">{a.summary.proposalsSent}</td><td className="hidden whitespace-nowrap px-3 py-1.5 text-right tabular-nums sm:table-cell sm:pr-4">{formatPerf('amount', a.summary.amountReceived)}</td></>}
                    </tr>
                  ))}
                </tbody>
              </table>
              {ranked.length > PEOPLE ? <button type="button" className="w-full border-t border-slate-100 py-2 text-xs font-semibold text-blue-700 hover:bg-slate-50" aria-expanded={everyone} onClick={() => setEveryone(v => !v)}>{everyone ? 'Show fewer' : `Show all ${ranked.length}`}</button> : null}
            </div>
          ) : null}
          {data.items.length ? <DemoDays items={data.items} showAssociate={!associate} />
            : <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500" data-testid="hr-ba-empty">No demos match these filters.</p>}
          {data.total > data.items.length ? <button type="button" className={`${ui.btn.secondary} w-full`} disabled={more} onClick={() => void next()}>{more ? 'Loading...' : `Show more (${data.total - data.items.length} left)`}</button> : null}
        </>
      ) : null}
    </div>
  );
};
export default HrBaDemoReports;
