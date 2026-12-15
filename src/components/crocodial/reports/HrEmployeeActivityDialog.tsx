import React, { useCallback, useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import type { CrocHrEmployeeActivity } from '../../../../shared/contracts';
import { CROC_CALL_TYPE, crocCallStatus } from '../../../../shared/crocodialCallLabels';
import { crocReportApi } from '../../../lib/api/crocodialReports';
import { savePdf } from '../../../lib/api/designStudioWeekly';
import { errorMessage } from '../../../lib/api/client';
import { toast } from '../../feedback/AppFeedback';
import { DIVISION_LABEL, istDateTime, percent, periodText, roleLabel, talkTime } from './format';
import { ui } from '../ui';

/**
 * "View Activity": one employee's Crocodial activity for the period HR is looking at, read straight from the synchronised data: the figures (the same as
 * the department report), every call with its type, duration and status (newest first, paged), and the follow-ups. Phone numbers show their last four
 * digits only, as on every Crocodial screen.
 */
const PAGE = 50;
const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2">
    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className="mt-0.5 text-base font-extrabold tabular-nums text-slate-900">{value}</p>
  </div>
);

export const HrEmployeeActivityDialog: React.FC<{ profileId: string; name: string; from: string; to: string; onClose: () => void }> = ({ profileId, name, from, to, onClose }) => {
  const [data, setData] = useState<CrocHrEmployeeActivity | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setError('');
    crocReportApi.hrEmployee(profileId, from, to, page, PAGE).then(setData).catch(e => setError(errorMessage(e)));
  }, [profileId, from, to, page]);
  useEffect(load, [load]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  const download = async () => {
    setBusy(true);
    try { savePdf(await crocReportApi.hrEmployeePdf(profileId, from, to)); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const p = data?.person;
  const pages = data ? Math.max(1, Math.ceil(data.calls.total / PAGE)) : 1;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3" role="dialog" aria-modal="true" aria-label={`${name}: Crocodial activity`} data-testid="hr-employee-dialog">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-slate-900">{name}</h2>
            <p className="text-xs text-slate-500">{p ? `${roleLabel(p.designation)} · ${p.departmentName} · ${DIVISION_LABEL[p.division]} · ` : ''}{periodText(from, to)}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className={ui.btn.secondarySm} onClick={download} disabled={busy || !!error} data-testid="hr-employee-pdf"><Download className="h-3.5 w-3.5" aria-hidden /> {busy ? 'Preparing…' : 'Download PDF'}</button>
            <button type="button" className={ui.btn.ghostSm} onClick={onClose} aria-label="Close"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        </div>
        <div className="space-y-3 overflow-y-auto p-4">
          {error ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error} <button type="button" className="underline" onClick={load}>Try again</button></p> : null}
          {!data && !error ? <p className="text-xs text-slate-500" role="status">Loading…</p> : null}
          {data && p ? (
            <>
              <p className="text-[11px] text-slate-500">Last synchronised {p.lastSyncAt ? istDateTime(p.lastSyncAt) : 'not available'} · Latest activity {p.lastActivityAt ? istDateTime(p.lastActivityAt) : 'none in this period'} · Source: Crocodial (read-only)</p>
              {!p.available || !p.calls ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">Crocodial data has not been read for this employee yet, so there is no activity to show (nothing is counted as zero).</p>
              ) : (
                <>
                  {p.stale ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">This data is more than 24 hours old; it shows Crocodial as of its last synchronisation.</p> : null}
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8" data-testid="hr-employee-stats">
                    <Stat label="Outgoing calls" value={p.calls.made} /><Stat label="Connected" value={p.calls.connected} /><Stat label="Not connected" value={p.calls.notConnected} />
                    <Stat label="Connection %" value={percent(p.calls.connectRate)} /><Stat label="Talk time" value={talkTime(p.calls.talkSeconds)} /><Stat label="Unique numbers" value={p.calls.uniqueNumbers} />
                    <Stat label="Follow-ups" value={p.followups ? `${p.followups.completed} / ${p.followups.scheduled}` : 'N/A'} /><Stat label="Incoming / missed" value={`${p.calls.incoming} / ${p.calls.missed}`} />
                  </div>
                  <h3 className="text-xs font-bold text-slate-800">Calls ({data.calls.total})</h3>
                  {data.calls.items.length === 0 ? <p className="text-xs text-slate-500">No calls in this period.</p> : (
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-left text-xs" aria-label="Calls" data-testid="hr-employee-calls">
                        <thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr>{['Date and time', 'Type', 'Contact', 'Phone', 'Lead status', 'Duration', 'Status'].map((h, i) => <th key={h} scope="col" className={`px-2.5 py-2 font-semibold ${i === 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.calls.items.map((c, i) => (
                            <tr key={`${c.callAt}-${i}`}>
                              <td className="whitespace-nowrap px-2.5 py-2">{istDateTime(c.callAt)}</td>
                              <td className="px-2.5 py-2">{CROC_CALL_TYPE[c.type] ?? c.type}</td>
                              <td className="px-2.5 py-2">{c.contactName ?? '–'}</td>
                              <td className="px-2.5 py-2 tabular-nums">{c.phone ?? '–'}</td>
                              <td className="px-2.5 py-2">{c.leadStatus ?? '–'}</td>
                              <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums">{c.durationSeconds === null ? '–' : talkTime(c.durationSeconds)}</td>
                              <td className="px-2.5 py-2">{crocCallStatus(c)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {pages > 1 ? (
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <button type="button" className={ui.btn.secondarySm} disabled={page <= 1} onClick={() => setPage(x => x - 1)}>Previous</button>
                      <span>Page {page} of {pages}</span>
                      <button type="button" className={ui.btn.secondarySm} disabled={page >= pages} onClick={() => setPage(x => x + 1)}>Next</button>
                    </div>
                  ) : null}
                  <h3 className="text-xs font-bold text-slate-800">Follow-ups scheduled in this period ({data.followups.total})</h3>
                  {data.followups.items.length === 0 ? <p className="text-xs text-slate-500">None.</p> : (
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-left text-xs" aria-label="Follow-ups">
                        <thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr>{['Scheduled for', 'Lead', 'Note', 'Status'].map(h => <th key={h} scope="col" className="px-2.5 py-2 font-semibold">{h}</th>)}</tr></thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.followups.items.map((f, i) => (
                            <tr key={`${f.scheduledAt}-${i}`}>
                              <td className="whitespace-nowrap px-2.5 py-2">{istDateTime(f.scheduledAt)}</td><td className="px-2.5 py-2">{f.leadName ?? '–'}</td><td className="px-2.5 py-2">{f.note ?? '–'}</td>
                              <td className="px-2.5 py-2">{f.done ? 'Completed' : f.overdue ? 'Overdue' : 'Pending'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
export default HrEmployeeActivityDialog;
