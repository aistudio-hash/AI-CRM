import React, { useCallback, useEffect, useState } from 'react';
import type { DemoPerformanceRow, PipelineDemo } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { FEED_PAGE_SIZE } from '../../lib/paging';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, TemperatureBadge } from '../telecaller/ui';
import { languageName } from './locales';

const STATUS: Record<string, string> = { SCHEDULED: 'Booked', RESCHEDULED: 'Rescheduled', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };

/** The demos a telecaller booked (newest first, paged): the client's time, the Business Associate, whether they interpret. */
export const MyDemosPage: React.FC = () => {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; items: PipelineDemo[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); demoPipelineApi.mine(page, FEED_PAGE_SIZE).then(setData, err => (setError(errorMessage(err)), setData({ total: 0, items: [] }))); }, [page]);
  useEffect(load, [load]);
  // this week's own figures (20270318000100): the MD's headline metric first
  const [mine, setMine] = useState<{ row: DemoPerformanceRow | null; metric: string } | null>(null);
  useEffect(() => { demoPipelineApi.performance({ role: 'TELECALLER' }).then(r => setMine({ row: r.rows[0] ?? null, metric: r.headlineMetric }), () => setMine(null)); }, []);
  return (
    <div className="space-y-5">
      <PageTitle title="My Demos" subtitle="The demos you booked and the demos the Business Associate scheduled for your leads. The demo incentive counts when the demo is completed with the authorised person present." />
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
        {data === null ? <Spinner label="Loading demos…" /> : data.items.length === 0 ? (
          <EmptyState title="No demo booked yet">Open a lead and press Book demo while the client is on the call.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.items.map(d => (
              <li key={d.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-slate-900 text-sm truncate">{d.client?.company || d.client?.name} · {d.service}</div>
                  <div className="text-xs text-slate-500">{d.clientLocalStart ?? new Date(d.startsAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}{d.clientLocalStart ? ' (client time)' : ''} · {d.language ? `${languageName(d.language)} · ` : ''}with {d.businessAssociate?.name}{d.interpreter ? ' · you interpret' : ''}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {d.temperature && <TemperatureBadge value={d.temperature} />}
                  {d.bookedVia === 'BA' && <span className="text-slate-500">Scheduled by the BA</span>}
                  {(d.rescheduleCount ?? 0) > 0 && <span className="text-slate-500">Moved {d.rescheduleCount}×</span>}
                  {d.noShow === 'CLIENT' && <span className="font-semibold text-rose-700">Client did not join</span>}
                  {d.followUp && <span className="text-slate-500">Follow-up {d.followUp}</span>}
                  {d.meetingLink && ['SCHEDULED', 'RESCHEDULED'].includes(d.status) && (
                    <a href={d.meetingLink} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">Meet link</a>
                  )}
                  <span className="inline-flex rounded-full px-2.5 py-0.5 font-bold bg-slate-100 text-slate-700">{STATUS[d.status] ?? d.status}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {data && data.total > FEED_PAGE_SIZE && <Pager page={page} pageSize={FEED_PAGE_SIZE} total={data.total} noun="demos" onPage={setPage} />}
    </div>
  );
};
