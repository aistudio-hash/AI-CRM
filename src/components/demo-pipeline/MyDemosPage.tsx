import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEMO_WORKFLOW_LABEL, DEMO_WORKFLOW_STATUSES, type DemoPerformanceRow, type TelecallerDemoList, type TelecallerDemoMetrics, type TelecallerDemoRow } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi, demoPipelineApi } from '../../lib/api/endpoints';
import { FEED_PAGE_SIZE } from '../../lib/paging';
import { useLiveReload } from '../../lib/useLiveReload';
import { DemoWorkflowBadge, QualificationBadge, TelecallerDemoCards, clockText, dayText, stampText } from '../business-associate/SyncParts';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, TELECALLER_CHANGED, tcSelect } from '../telecaller/ui';
import { languageName } from './locales';
import { DemoReadyPanel } from './DemoReadyPanel';
import { SchedulingRequestsPanel } from './SchedulingRequestsPanel';

/**
 * My Demos (Telecaller): every lead of this Telecaller that has a demo status, read from the same lead / contact / demo rows the Business
 * Associate works on, so a schedule, a reschedule, a completion or a cancellation shows here as soon as the Business Associate saves it.
 */
// Appointo V1: the presenter can differ from the client's Business Associate (who keeps the client); show both when they do
const whoText = (d: TelecallerDemoRow) => {
  const ba = d.businessAssociate?.name, presenter = d.demo?.presenter?.name;
  if (presenter && d.demo?.presenter?.id !== d.businessAssociate?.id) return ba ? `${presenter} presents · client's BA ${ba}` : presenter;
  return ba ?? presenter ?? '';
};

export const MyDemosPage: React.FC<{ highlightLeadId?: string }> = ({ highlightLeadId }) => {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [data, setData] = useState<TelecallerDemoList | null>(null);
  const [metrics, setMetrics] = useState<TelecallerDemoMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(() => {
    const n = ++seq.current;
    setError(null);
    businessAssociateApi.telecallerDemos({ status: status || undefined, page, pageSize: FEED_PAGE_SIZE }).then(
      r => { if (alive.current && n === seq.current) setData(r); },
      err => { if (alive.current && n === seq.current) { setError(errorMessage(err)); setData(d => d ?? { total: 0, page: 1, pageSize: FEED_PAGE_SIZE, items: [] }); } }
    );
    businessAssociateApi.telecallerDemoMetrics().then(m => { if (alive.current) setMetrics(m); }, () => undefined);
  }, [status, page]);
  useEffect(() => { setPage(1); }, [status]);
  useEffect(load, [load]);
  // the Business Associate's changes reach this Telecaller as notifications (their own row of the notifications table), their own lead edits as customers rows
  useLiveReload(load, ['notifications', 'customers'], [TELECALLER_CHANGED]);

  // this week's own figures (20270318000100): the MD's headline metric first
  const [mine, setMine] = useState<{ row: DemoPerformanceRow | null; metric: string } | null>(null);
  useEffect(() => { demoPipelineApi.performance({ role: 'TELECALLER' }).then(r => setMine({ row: r.rows[0] ?? null, metric: r.headlineMetric }), () => setMine(null)); }, []);

  return (
    <div className="space-y-5">
      <PageTitle title="My Demos" subtitle="The demos of your leads. The Business Associate schedules and runs them; every status change appears here. The demo incentive counts when the demo is completed with the authorised person present." />
      <TelecallerDemoCards metrics={metrics} />
      <DemoReadyPanel onBooked={load} />
      <SchedulingRequestsPanel onBooked={load} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {mine?.row && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-testid="my-demo-week">
          {[['Completed this week', String(mine.row.completed)], ['Booked this week', String(mine.row.booked ?? 0)], ['Show rate', mine.row.showRate === null ? '–' : `${mine.row.showRate}%`],
            ['Rank in your group', mine.row.peerRank ? `${mine.row.peerRank} of ${mine.row.peerSize}` : 'Not evaluated yet']].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-[11px] text-slate-500">{k}</div><div className="text-lg font-extrabold text-slate-900">{v}</div></div>
          ))}
        </div>
      )}
      <Card>
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100">
          <label htmlFor="md-status" className="sr-only">Demo status</label>
          <select id="md-status" className={tcSelect} value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All demo statuses</option>
            {DEMO_WORKFLOW_STATUSES.map(s => <option key={s} value={s}>{DEMO_WORKFLOW_LABEL[s]}</option>)}
          </select>
        </div>
        {data === null ? <Spinner label="Loading demos…" /> : data.items.length === 0 ? (
          <EmptyState title="No demo yet">Open a lead and press Demo required, or Book demo while the client is on the call.</EmptyState>
        ) : (
          <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-[13px] min-w-[980px]" data-testid="my-demos-table">
              <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">
                {['Lead', 'Business', 'Qualification', 'Demo status', 'Business Associate', 'Demo date', 'Demo time', 'Google Meet', 'Last updated'].map(h => <th key={h} scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map(d => (
                  <tr key={d.id} data-lead-id={d.leadId} className={`hover:bg-slate-50/60 ${highlightLeadId === d.leadId ? 'bg-blue-50/40' : ''}`}>
                    <td className="px-3 py-3 font-semibold text-slate-900">{d.clientName}</td>
                    <td className="px-3 py-3 text-slate-600">{d.businessName || '-'}</td>
                    <td className="px-3 py-3"><QualificationBadge value={d.leadTemperature} /></td>
                    <td className="px-3 py-3"><DemoWorkflowBadge status={d.demoStatus} /></td>
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{whoText(d) || '-'}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{dayText(d.demo?.startsAt)}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{d.demo ? `${clockText(d.demo.startsAt)} – ${clockText(d.demo.endsAt)}` : '-'}</td>
                    <td className="px-3 py-3">{d.demo?.meetingLink && (d.demo.status === 'SCHEDULED' || d.demo.status === 'RESCHEDULED') ? <a href={d.demo.meetingLink} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline whitespace-nowrap">Join Google Meet</a> : <span className="text-slate-400">-</span>}</td>
                    <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{stampText(d.lastUpdated)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="md:hidden divide-y divide-slate-100" data-testid="my-demos-list">
            {data.items.map(d => (
              <li key={d.id} data-lead-id={d.leadId} className="px-4 py-3 space-y-1">
                <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="font-semibold text-slate-900 text-sm truncate">{d.businessName || d.clientName}{d.demo?.service ? ` · ${d.demo.service}` : ''}</div><div className="text-xs text-slate-500">{d.clientName}</div></div><DemoWorkflowBadge status={d.demoStatus} /></div>
                <div className="text-xs text-slate-500">
                  {d.demo ? `${d.demo.clientLocalStart ? `${d.demo.clientLocalStart} (client time)` : `${dayText(d.demo.startsAt)}, ${clockText(d.demo.startsAt)}`}` : 'Not scheduled yet'}
                  {d.demo?.language ? ` · ${languageName(d.demo.language)}` : ''} · with {whoText(d) || 'a Business Associate'}{d.demo?.youInterpret ? ' · you interpret' : ''}
                </div>
                <div className="flex items-center gap-2"><QualificationBadge value={d.leadTemperature} />{d.demo?.meetingLink && (d.demo.status === 'SCHEDULED' || d.demo.status === 'RESCHEDULED') && <a href={d.demo.meetingLink} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-blue-600 hover:underline">Join Google Meet</a>}</div>
              </li>
            ))}
          </ul>
          </>
        )}
      </Card>
      {data && data.total > FEED_PAGE_SIZE && <Pager page={page} pageSize={FEED_PAGE_SIZE} total={data.total} noun="demos" onPage={setPage} />}
    </div>
  );
};
