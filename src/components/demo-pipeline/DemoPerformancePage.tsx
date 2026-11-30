import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import type { DemoLanguageGap, DemoPerformance, DemoPerformanceRow } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, tcBtn, tcInput } from '../telecaller/ui';
import { languageName } from './locales';

const HEADLINE: Record<DemoPerformance['headlineMetric'], string> = {
  DEMOS_COMPLETED: 'Demos completed successfully', SHOW_RATE: 'Show rate', DEMO_TO_SALE: 'Demo to sale', DEMOS_BOOKED: 'Demos booked'
};
const PAGE = 20;
const monday = (d: Date) => { const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const dow = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - dow); return x.toISOString().slice(0, 10); };
const addDays = (iso: string, n: number) => { const x = new Date(`${iso}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const pct = (v: number | null) => (v === null || v === undefined ? '–' : `${v}%`);
const num = (v: number | null | undefined) => (v === null || v === undefined ? '–' : String(v));

/**
 * Demo performance (phase 4): telecallers by the MD's headline metric (default: demos completed successfully), ranked within their peer
 * group (same language and country), with demos booked, show rate, demo -> sale and calls alongside; Business Associates with running long
 * and hand-backs; the language gap report (CEO, MD, HR) with a CSV download. A week is preliminary until it is over.
 */
export const DemoPerformancePage: React.FC<{ showGap?: boolean }> = ({ showGap = false }) => {
  const [tab, setTab] = useState<'TELECALLER' | 'BA' | 'GAP'>('TELECALLER');
  const tabs: [typeof tab, string][] = [['TELECALLER', 'Telecallers'], ['BA', 'Business Associates'], ...(showGap ? [['GAP', 'Language gap'] as [typeof tab, string]] : [])];
  return (
    <div className="space-y-5">
      <PageTitle title="Demo performance" subtitle="Ranked within the same language and country. Someone with nothing to count is not evaluated, never a low performer." />
      <div role="tablist" aria-label="Demo performance" className="flex flex-wrap gap-2">
        {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? tcBtn.primary : tcBtn.secondary} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {tab === 'GAP' ? <LanguageGap /> : <PerformanceTable key={tab} role={tab} />}
    </div>
  );
};

const PerformanceTable: React.FC<{ role: 'TELECALLER' | 'BA' }> = ({ role }) => {
  const [week, setWeek] = useState(() => monday(new Date()));
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DemoPerformance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    demoPipelineApi.performance({ role, week, page, pageSize: PAGE }).then(setData, err => setError(errorMessage(err)));
  }, [role, week, page]);
  useEffect(load, [load]);
  const head = data ? HEADLINE[data.headlineMetric] : '';
  const fmtHead = (r: DemoPerformanceRow) => !r.evaluated ? 'Not evaluated' : data?.headlineMetric === 'SHOW_RATE' || data?.headlineMetric === 'DEMO_TO_SALE' ? pct(r.headline) : num(r.headline);
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={tcBtn.secondary} aria-label="Previous week" onClick={() => { setWeek(w => addDays(w, -7)); setPage(1); }}><ChevronLeft className="w-4 h-4" aria-hidden="true" /></button>
        <span className="text-sm font-semibold text-slate-800" data-testid="perf-week">{data ? `${data.weekStart} – ${data.weekEnd}` : week}</span>
        <button type="button" className={tcBtn.secondary} aria-label="Next week" onClick={() => { setWeek(w => addDays(w, 7)); setPage(1); }}><ChevronRight className="w-4 h-4" aria-hidden="true" /></button>
        {data && <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${data.status === 'FINAL' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>{data.status === 'FINAL' ? 'Final' : 'Preliminary (week not over)'}</span>}
        {data && <span className="text-xs text-slate-500">Headline: <b>{head}</b></span>}
      </div>
      <Card>
        {data === null ? <Spinner label="Loading…" /> : data.rows.length === 0 ? <EmptyState title="Nobody to show">There is nobody you can see for this week.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm min-w-[860px]">
              <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">
                {['Peer group', 'Rank', 'Name', head, ...(role === 'TELECALLER' ? ['Booked'] : []), 'Completed', 'Show rate', 'Demo → sale', ...(role === 'TELECALLER' ? ['Calls'] : ['Ran long', 'Handed back']), 'BA no-shows']
                  .map(h => <th key={h} scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.rows.map(r => (
                  <tr key={r.profileId} className={r.evaluated ? '' : 'text-slate-400'}>
                    <td className="px-3 py-2.5 whitespace-nowrap" title={`${languageName(r.language)} · ${r.country ?? 'no country set'}`}>{r.peerGroup}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{r.peerRank ? `${r.peerRank} of ${r.peerSize}` : '–'}</td>
                    <td className="px-3 py-2.5"><div className="font-semibold text-slate-900">{r.name}</div>{r.department && <div className="text-xs text-slate-500">{r.department}</div>}</td>
                    <td className="px-3 py-2.5 font-bold whitespace-nowrap">{fmtHead(r)}</td>
                    {role === 'TELECALLER' && <td className="px-3 py-2.5">{num(r.booked)}</td>}
                    <td className="px-3 py-2.5">{r.completed}</td>
                    <td className="px-3 py-2.5">{pct(r.showRate)}</td>
                    <td className="px-3 py-2.5">{pct(r.demoToSale)}</td>
                    {role === 'TELECALLER' ? <td className="px-3 py-2.5">{num(r.calls)}</td> : <><td className="px-3 py-2.5">{num(r.runningLong)}</td><td className="px-3 py-2.5">{num(r.handBacks)}</td></>}
                    <td className="px-3 py-2.5">{r.baNoShows}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {data && <p className="text-xs text-slate-500">Show rate: demos held of those due (a client who did not join counts against it; a BA who did not start does not). Demo → sale: completed demos whose lead became a customer within {data.saleWindowDays} days.</p>}
      {data && data.total > PAGE && <Pager page={page} pageSize={PAGE} total={data.total} noun="people" onPage={setPage} />}
    </>
  );
};

const LanguageGap: React.FC = () => {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(addDays(today, -27));
  const [to, setTo] = useState(today);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DemoLanguageGap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); demoPipelineApi.languageGap({ from, to, page, pageSize: PAGE }).then(setData, err => setError(errorMessage(err))); }, [from, to, page]);
  useEffect(load, [load]);
  const download = async () => {
    try {
      const f = await demoPipelineApi.languageGapCsv({ from, to });
      const url = URL.createObjectURL(new Blob([f.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = f.fileName; a.click(); URL.revokeObjectURL(url);
    } catch (err) { setError(errorMessage(err)); }
  };
  const trend = (now: number, before: number) => (now > before ? `▲ ${before}` : now < before ? `▼ ${before}` : `= ${before}`);
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-600">From<input type="date" className={`${tcInput} block`} value={from} max={to} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label>
        <label className="text-xs text-slate-600">To<input type="date" className={`${tcInput} block`} value={to} min={from} onChange={e => { setTo(e.target.value); setPage(1); }} /></label>
        <button type="button" className={tcBtn.secondary} onClick={() => void download()}><Download className="w-4 h-4" aria-hidden="true" /> Download CSV</button>
      </div>
      <Card>
        {data === null ? <Spinner label="Loading…" /> : data.rows.length === 0 ? <EmptyState title="No language gap">Every demo in this period had a Business Associate who speaks the client's language.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm min-w-[760px]">
              <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">
                {['Language', 'Country', 'Demos with an interpreter', 'Searches nobody could serve', 'Leads waiting', 'BAs who speak it'].map(h => <th key={h} scope="col" className="px-3 py-2.5 font-medium">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.rows.map(r => (
                  <tr key={`${r.language}-${r.country}`}>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{languageName(r.language)}</td>
                    <td className="px-3 py-2.5">{r.country ?? '–'}</td>
                    <td className="px-3 py-2.5">{r.interpretedDemos} <span className="text-xs text-slate-400" title="the period before">{trend(r.interpretedDemos, r.interpretedBefore)}</span></td>
                    <td className="px-3 py-2.5">{r.unmetRequests} <span className="text-xs text-slate-400" title="the period before">{trend(r.unmetRequests, r.unmetBefore)}</span></td>
                    <td className="px-3 py-2.5">{r.leadsWaiting}</td>
                    <td className={`px-3 py-2.5 ${r.baSpeakers === 0 ? 'font-bold text-rose-700' : ''}`}>{r.baSpeakers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {data && <p className="text-xs text-slate-500">Compared with {data.previousFrom} – {data.previousTo} (▲ more now, ▼ fewer). Biggest need first: hire Business Associates who speak these languages.</p>}
      {data && data.total > PAGE && <Pager page={page} pageSize={PAGE} total={data.total} noun="languages" onPage={setPage} />}
    </>
  );
};
