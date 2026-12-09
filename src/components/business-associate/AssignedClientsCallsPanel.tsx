import React, { useCallback, useEffect, useState } from 'react';
import type { BaAssignedCalls } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { useLiveReload } from '../../lib/useLiveReload';
import { Card } from '../tasks/head/headParts';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, dateTimeText } from '../telecaller/ui';
import { CallHistoryDialog, talkTime } from './DemoBoardPage';
import { toIsoDate } from './ui';

/**
 * Crocodial › Assigned clients: the Crocodial calls made to the clients handed to this Business Associate, by anyone (the Telecaller who
 * found them, or the Business Associate). Kept apart from "My calls" (the Business Associate's own calling) so neither is counted twice.
 * Crocodial is synced read-only every few minutes; demo figures come from the CRM's demo schedule.
 */
const PERIODS = [{ days: 7, label: 'Last 7 days' }, { days: 30, label: 'Last 30 days' }, { days: 90, label: 'Last 90 days' }];

export const AssignedClientsCallsPanel: React.FC = () => {
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BaAssignedCalls | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ contactId: string; client: string } | null>(null);
  const load = useCallback(() => {
    setError(null);
    const to = new Date();
    const from = new Date(Date.now() - (days - 1) * 86400e3);
    demoPipelineApi.assignedCalls({ from: toIsoDate(from), to: toIsoDate(to), page, pageSize: 20 }).then(setData, e => setError(errorMessage(e)));
  }, [days, page]);
  useEffect(load, [load]);
  useLiveReload(load, ['ba_contacts', 'ba_demos']);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const tiles: [string, React.ReactNode][] = data ? [
    ['Clients linked to Crocodial', data.linkedClients], ['Calls', data.totals.total], ['Connected', data.totals.connected], ['Missed', data.totals.missed],
    ['Talk time', talkTime(data.totals.talkSeconds)], ['By you', data.totals.mine], ['By others', data.totals.others], ['Follow-ups due', data.followupsDue],
    ['Demos scheduled', data.demos.scheduled], ['Demos completed', data.demos.completed], ['Demos to schedule', data.demos.pending]
  ] : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">Assigned clients in Crocodial</h1>
          <p className="text-xs text-slate-500">Calls to the clients handed to you, by anyone. Your own calling is under My calls.</p>
        </div>
        <select aria-label="Period" className="h-10 rounded-xl border border-slate-200 px-3 text-sm" value={days} onChange={e => { setDays(Number(e.target.value)); setPage(1); }}>
          {PERIODS.map(p => <option key={p.days} value={p.days}>{p.label}</option>)}
        </select>
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data ? (!error && <Spinner />) : <>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
          {tiles.map(([l, v]) => <div key={l} className="rounded-xl border border-slate-200 bg-white p-3"><span className="block text-[11px] text-slate-500">{l}</span><span className="text-lg font-extrabold">{v}</span></div>)}
        </div>
        <Card>
          {data.items.length === 0 ? <EmptyState title="No Crocodial calls to your clients in this period." /> : (
            <ul className="divide-y divide-slate-100">
              {data.items.map((c, i) => (
                <li key={i} className="px-4 py-3 flex flex-wrap items-center gap-3 text-xs">
                  <button type="button" className="font-bold text-blue-700 hover:underline" onClick={() => setOpen({ contactId: c.contactId, client: c.client })}>{c.client}</button>
                  <span>{dateTimeText(c.at)}</span>
                  <span>{c.type ?? 'Call'}</span>
                  <span className={c.connected ? 'text-emerald-700' : 'text-rose-700'}>{c.connected ? `Connected · ${talkTime(c.seconds)}` : 'Not connected'}</span>
                  <span className="text-slate-500">by {c.byMe ? 'you' : c.by}</span>
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <div className="p-3 flex items-center justify-end gap-2 text-xs">
              <button type="button" className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
              <span>Page {page} of {pages}</span>
              <button type="button" className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
            </div>
          )}
        </Card>
      </>}
      {open && <CallHistoryDialog item={{ contactId: open.contactId, client: { name: open.client, company: null } }} onClose={() => setOpen(null)} />}
    </div>
  );
};
