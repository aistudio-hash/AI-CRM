import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FOLLOW_UP_PURPOSES, FOLLOW_UP_PURPOSE_LABELS, type FollowUpList, type FollowUpView } from '../../../../shared/leadFollowUps';
import { leadFollowUpsApi } from '../../../lib/api/leadFollowUps';
import { userMessage } from '../../../lib/feedback/errors';
import { fmtDateTime } from '../../payments/PaymentBits';
import { FollowUpPill, FollowUpResultForm } from '../../leads/FollowUpForms';
import { btn, Card, ErrorBanner, Pager, selectCls, Spinner } from './shared';

const VIEWS: { id: FollowUpView; label: string; empty: string }[] = [
  { id: 'OVERDUE', label: 'Overdue', empty: 'Nothing is overdue.' },
  { id: 'TODAY', label: 'Today', empty: 'No follow-up is planned for today.' },
  { id: 'UPCOMING', label: 'Upcoming', empty: 'No follow-up is planned after today.' },
  { id: 'CLOSED', label: 'Closed', empty: 'No follow-up was closed in the last 90 days.' }
];

/**
 * The follow-ups over all the leads the reader works on: overdue, today, upcoming and the ones closed lately. The database decides whose leads those are
 * (their own, their team's, their department's). `readOnly`: open the lead only (the Managing Director's department page).
 * `version`: a new number reads the list again (a lead opened over it was closed).
 */
export const FollowUpsView: React.FC<{ onOpen: (leadId: string) => void; departmentId?: string; readOnly?: boolean; version?: number }> = ({ onOpen, departmentId, readOnly, version }) => {
  const [view, setView] = useState<FollowUpView>('TODAY');
  const [ownerId, setOwnerId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<FollowUpList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const seq = useRef(0);
  const load = useCallback(() => {
    const n = ++seq.current; // an older answer never replaces a newer one
    leadFollowUpsApi.list({ view, ownerId: ownerId || undefined, purpose: purpose || undefined, departmentId, page, pageSize: 25 })
      .then(d => { if (n === seq.current) { setData(d); setError(null); } }, e => { if (n === seq.current) setError(userMessage(e)); });
  }, [view, ownerId, purpose, departmentId, page]);
  useEffect(load, [load, version]);
  useEffect(() => { setClosing(null); }, [view, ownerId, purpose, page]);
  const count = (v: FollowUpView) => (data && v !== 'CLOSED' ? data.counts[v === 'OVERDUE' ? 'overdue' : v === 'TODAY' ? 'today' : 'upcoming'] : null);
  const now = VIEWS.find(v => v.id === view)!;

  return (
    <div className="space-y-4" data-testid="followups-view">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Follow-ups</h1>
        <p className="mt-0.5 text-xs text-slate-500">What has to be done next on the leads, by date. Add the result when it is done: it goes into the lead's contact history.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Which follow-ups">
          {VIEWS.map(v => (
            <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => { setView(v.id); setPage(1); }} data-testid={`fuv-${v.id.toLowerCase()}`}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${view === v.id ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
              {v.label}{count(v.id) !== null && <span className="ml-1.5 tabular-nums">{count(v.id)}</span>}
            </button>
          ))}
        </div>
        {data && (data.owners.length > 1 || ownerId) && (
          <label className="text-[11px] font-semibold text-slate-600 space-y-1">
            <span className="block">Employee</span>
            <select className={selectCls} value={ownerId} onChange={e => { setOwnerId(e.target.value); setPage(1); }} data-testid="fuv-owner">
              <option value="">Everyone</option>
              {data.owners.map(o => <option key={o.id} value={o.id}>{o.fullName} ({o.open})</option>)}
            </select>
          </label>
        )}
        <label className="text-[11px] font-semibold text-slate-600 space-y-1">
          <span className="block">Purpose</span>
          <select className={selectCls} value={purpose} onChange={e => { setPurpose(e.target.value); setPage(1); }} data-testid="fuv-purpose">
            <option value="">Every purpose</option>
            {FOLLOW_UP_PURPOSES.map(p => <option key={p} value={p}>{FOLLOW_UP_PURPOSE_LABELS[p]}</option>)}
          </select>
        </label>
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data ? !error && <Spinner label="Loading follow-ups…" /> : (
        <Card>
          {data.items.length === 0 ? <p className="p-6 text-center text-sm text-slate-500" data-testid="fuv-empty">{now.empty}</p> : (
            <ul className="divide-y divide-slate-100">
              {data.items.map(f => (
                <li key={f.id} className="p-4 text-xs space-y-1.5" data-testid="fuv-row">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 break-words">{f.company || f.leadName}</span>
                        <FollowUpPill status={f.status} dueAt={f.dueAt} />
                      </div>
                      <p className="text-slate-600">{fmtDateTime(f.dueAt)} · <span className="font-semibold">{FOLLOW_UP_PURPOSE_LABELS[f.purpose]}</span></p>
                      <p className="text-slate-500">{[f.company ? f.leadName : null, f.owner?.fullName ?? 'Not assigned'].filter(Boolean).join(' · ')}{f.phone && <> · <a className="text-indigo-700 font-semibold hover:underline" href={`tel:${f.phone}`}>{f.phone}</a></>}</p>
                      {f.notes && <p className="text-slate-700 whitespace-pre-line break-words">{f.notes}</p>}
                      {f.outcome && <p className="text-slate-700 whitespace-pre-line break-words"><span className="font-semibold">{f.status === 'CANCELLED' ? 'Reason:' : 'Result:'}</span> {f.outcome}</p>}
                      {f.closedAt && <p className="text-[11px] text-slate-500">{f.closedBy ?? 'Closed'} · {fmtDateTime(f.closedAt)}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!readOnly && f.status === 'PLANNED' && closing !== f.id && <button type="button" className={btn.primary} onClick={() => setClosing(f.id)} data-testid="fuv-result">Add result</button>}
                      <button type="button" className={btn.secondary} onClick={() => onOpen(f.leadId)} data-testid="fuv-open">Open lead</button>
                    </div>
                  </div>
                  {closing === f.id && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                      <FollowUpResultForm leadId={f.leadId} followUpId={f.id} onCancel={() => setClosing(null)} onDone={() => { setClosing(null); if (data.items.length === 1 && page > 1) setPage(page - 1); else load(); }} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {data.total > data.pageSize && <div className="p-3"><Pager page={page} pageSize={data.pageSize} total={data.total} noun="follow-ups" onPage={setPage} /></div>}
        </Card>
      )}
    </div>
  );
};
