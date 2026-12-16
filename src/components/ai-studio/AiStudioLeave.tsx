import React, { useCallback, useEffect, useState } from 'react';
import { Check, Eye, X } from 'lucide-react';
import type { AiStudioLeaveRequest, LeaveStepStatus } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { hrApi } from '../../lib/api/endpoints';
import { errorMessage } from '../../lib/api/client';
import { formatDay } from '../../lib/officeTime';
import { LeaveStatusBadge } from '../leave/LeaveStatusBadge';

/**
 * AI Studio > Leave Management (the Super Admin, as AI Studio's Department Head). Every AI Studio leave request with the status of the Team Lead,
 * HR and Department Head steps. After the Team Lead, the Super Admin and HR decide together and neither waits for the other (migration 20270508000200);
 * the buttons call the same decide_leave the Leave panel uses, so the database decides who may act.
 */
const STEP: Record<LeaveStepStatus, { label: string; cls: string }> = {
  APPROVED: { label: 'Approved', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  PENDING: { label: 'Pending', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  REJECTED: { label: 'Rejected', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  WAITING: { label: 'Waiting', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  NOT_REQUIRED: { label: 'Not required', cls: 'bg-slate-50 text-slate-500 border-slate-200' },
  NOT_DECIDED: { label: 'Not decided', cls: 'bg-slate-50 text-slate-500 border-slate-200' }
};
const StepPill: React.FC<{ s?: LeaveStepStatus }> = ({ s }) => {
  const x = STEP[s ?? 'NOT_REQUIRED'];
  return <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${x.cls}`}>{x.label}</span>;
};
const field = 'h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm';
const btn = 'inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-50';
const range = (r: AiStudioLeaveRequest) => (r.startDate === r.endDate ? formatDay(r.startDate) : `${formatDay(r.startDate)} to ${formatDay(r.endDate)}`);
const kind = (r: AiStudioLeaveRequest) => (r.leaveType === 'HALF_DAY' ? `Half day (${r.halfDayShift === 'AFTERNOON' ? 'afternoon' : 'morning'})` : 'Full day');

const Details: React.FC<{ r: AiStudioLeaveRequest }> = ({ r }) => {
  const notes = [['Team Lead', r.teamLead], ['HR', r.hr], ['Department Head (Super Admin)', r.departmentHead]] as const;
  return (
    <div className="px-4 py-3 bg-slate-50 text-xs text-slate-700 space-y-2" data-testid="leave-details">
      <p><span className="font-semibold">Reason:</span> {r.reason}</p>
      {r.revisionNote ? <p><span className="font-semibold">Asked to change:</span> {r.revisionNote}</p> : null}
      <ul className="space-y-0.5">
        {notes.map(([label, d]) => d ? <li key={label}>{label}: {d.name ?? '-'}{d.note ? ` - "${d.note}"` : ''}</li> : null)}
      </ul>
      {r.timeline?.length ? (
        <ol className="space-y-0.5 text-slate-600">
          {r.timeline.map((t, i) => <li key={i}>{new Date(t.at).toLocaleString('en-IN')} · {t.stage.replace(/_/g, ' ').toLowerCase()}{t.by ? ` (${t.by})` : ''}: {t.decision.toLowerCase().replace(/_/g, ' ')}{t.note ? ` - "${t.note}"` : ''}</li>)}
        </ol>
      ) : null}
    </div>
  );
};

export const AiStudioLeave: React.FC = () => {
  const [f, setF] = useState({ search: '', from: '', to: '', status: '' });
  const [items, setItems] = useState<AiStudioLeaveRequest[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    aiStudioApi.leaveList({ search: f.search || undefined, from: f.from || undefined, to: f.to || undefined, status: f.status || undefined })
      .then(r => { setItems(r.items); setError(''); }, e => setError(errorMessage(e)));
  }, [f]);
  useEffect(load, [load]);
  const decide = async (r: AiStudioLeaveRequest, approve: boolean) => {
    setBusy(true);
    setError('');
    try { await hrApi.decideLeave(r.id, approve ? 'APPROVE' : 'REJECT', approve ? '' : note); setRejecting(null); setNote(''); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); load(); }
  };
  return (
    <div className="space-y-4" data-testid="ai-studio-leave">
      <div>
        <h2 className="text-lg font-extrabold text-slate-900">Leave Management</h2>
        <p className="text-sm text-slate-500">AI Studio leave requests. After the Team Lead approves, the Super Admin (Department Head) and HR decide at the same time; it is final when both approve.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-slate-600">Employee
          <input className={`${field} mt-1 block`} placeholder="Name" value={f.search} onChange={e => setF({ ...f, search: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">From
          <input type="date" className={`${field} mt-1 block`} value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">To
          <input type="date" className={`${field} mt-1 block`} value={f.to} min={f.from || undefined} onChange={e => setF({ ...f, to: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">Status
          <select className={`${field} mt-1 block`} value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>
            <option value="">All</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option><option value="REVISION_REQUIRED">Changes requested</option>
          </select></label>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>{['Employee', 'Designation', 'Leave type', 'Dates', 'Days', 'Team Lead', 'HR', 'Department Head', 'Final status', 'Actions'].map(h => <th key={h} className="px-3 py-2 font-semibold whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items === null ? <tr><td colSpan={10} className="px-3 py-4 text-slate-500" role="status">Loading…</td></tr>
              : !items.length ? <tr><td colSpan={10} className="px-3 py-4 text-slate-500">No leave requests match.</td></tr>
                : items.map(r => (
                  <React.Fragment key={r.id}>
                    <tr data-testid="leave-row" className="align-top">
                      <td className="px-3 py-2 font-semibold text-slate-900">{r.employeeName}</td>
                      <td className="px-3 py-2">{r.designation ?? '-'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{kind(r)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{range(r)}</td>
                      <td className="px-3 py-2">{r.days}</td>
                      <td className="px-3 py-2"><StepPill s={r.stageStatus?.TEAM_LEAD} /></td>
                      <td className="px-3 py-2"><StepPill s={r.stageStatus?.HR} /></td>
                      <td className="px-3 py-2"><StepPill s={r.stageStatus?.DEPARTMENT_HEAD} /></td>
                      <td className="px-3 py-2"><LeaveStatusBadge status={r.status} /></td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" className={`${btn} border border-slate-200 bg-white text-slate-700`} onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" /> View Details</button>
                          {r.canDecide ? <>
                            <button type="button" className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`} disabled={busy} onClick={() => void decide(r, true)} data-testid="leave-approve">
                              <Check className="h-3.5 w-3.5" aria-hidden="true" /> Approve</button>
                            <button type="button" className={`${btn} border border-rose-200 bg-white text-rose-700`} disabled={busy} onClick={() => { setRejecting(r.id); setNote(''); }} data-testid="leave-reject">
                              <X className="h-3.5 w-3.5" aria-hidden="true" /> Reject</button>
                          </> : null}
                        </div>
                      </td>
                    </tr>
                    {rejecting === r.id ? (
                      <tr><td colSpan={10} className="px-4 py-3 bg-rose-50/50">
                        <label className="block text-xs font-semibold text-slate-700">Reason for rejecting (the employee sees it)
                          <input className={`${field} mt-1 block w-full`} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>
                        <div className="mt-2 flex gap-2">
                          <button type="button" className={`${btn} bg-rose-600 text-white`} disabled={busy || note.trim().length < 3} onClick={() => void decide(r, false)}>Reject</button>
                          <button type="button" className={`${btn} border border-slate-200 bg-white text-slate-700`} onClick={() => setRejecting(null)}>Cancel</button>
                        </div>
                      </td></tr>
                    ) : null}
                    {open === r.id ? <tr><td colSpan={10} className="p-0"><Details r={r} /></td></tr> : null}
                  </React.Fragment>
                ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AiStudioLeave;
