import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Eye, X } from 'lucide-react';
import type { AiStudioLeaveRequest, LeaveStatus, LeaveStepStatus } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { hrApi } from '../../lib/api/endpoints';
import { errorMessage } from '../../lib/api/client';
import { formatDay } from '../../lib/officeTime';
import { LEAVE_STATUS_LABEL } from '../leave/LeaveStatusBadge';
import { SideDrawer } from '../common/SideDrawer';

/**
 * AI Studio > Leave Management (the Super Admin, as AI Studio's Department Head). Every AI Studio leave request with the status of the Team Lead,
 * HR and Department Head steps. After the Team Lead, the Super Admin and HR decide together and neither waits for the other (migration 20270508000200);
 * the buttons call the same decide_leave the Leave panel uses, so the database decides who may act. This file is layout only: a compact table on wide
 * screens, cards below, the full story in a drawer. The status filter runs here so the four summary cards always count every request in the date range.
 */
const GREEN = 'bg-emerald-50 text-emerald-800 border-emerald-200';
const AMBER = 'bg-amber-50 text-amber-800 border-amber-200';
const RED = 'bg-rose-50 text-rose-800 border-rose-200';
const GREY = 'bg-slate-50 text-slate-600 border-slate-200';
const STEP: Record<LeaveStepStatus, { label: string; cls: string; hint: string }> = {
  APPROVED: { label: 'Approved', cls: GREEN, hint: 'Approved' },
  PENDING: { label: 'Pending', cls: AMBER, hint: 'Waiting for this decision now' },
  REJECTED: { label: 'Rejected', cls: RED, hint: 'Rejected' },
  WAITING: { label: 'Waiting', cls: GREY, hint: 'Waiting for an earlier step' },
  NOT_REQUIRED: { label: 'N/A', cls: GREY, hint: 'Not part of this request' },
  NOT_DECIDED: { label: 'N/A', cls: GREY, hint: 'Not decided: the request was closed before this step' }
};
const STEPS = [['TEAM_LEAD', 'Team Lead'], ['HR', 'HR'], ['DEPARTMENT_HEAD', 'Dept Head']] as const;
const pill = 'inline-flex justify-center rounded-full border py-0.5 text-[10px] font-bold whitespace-nowrap';

const StepPill: React.FC<{ s?: LeaveStepStatus; who: string; name?: string | null }> = ({ s, who, name }) => {
  const x = STEP[s ?? 'NOT_REQUIRED'];
  return <span className={`${pill} w-[4.5rem] ${x.cls}`} title={`${who}: ${x.hint}${name ? ` (${name})` : ''}`}>{x.label}</span>;
};
/** The final status in one short word; the long label ("Pending Super Admin and HR Approval") is the tooltip and is in the drawer. */
const finalOf = (s: LeaveStatus) => {
  const long = LEAVE_STATUS_LABEL[s];
  if (s === 'APPROVED') return { label: 'Approved', cls: GREEN, long };
  if (s.startsWith('REJECTED')) return { label: 'Rejected', cls: RED, long };
  if (s === 'REVISION_REQUIRED') return { label: 'Changes asked', cls: 'bg-orange-50 text-orange-800 border-orange-200', long };
  return { label: 'Pending', cls: AMBER, long };
};
const FinalPill: React.FC<{ s: LeaveStatus }> = ({ s }) => {
  const x = finalOf(s);
  return <span className={`${pill} w-[5.5rem] ${x.cls}`} title={x.long}>{x.label}</span>;
};
const bucket = (s: LeaveStatus) => (s === 'APPROVED' ? 'APPROVED' : s.startsWith('REJECTED') ? 'REJECTED' : s === 'REVISION_REQUIRED' ? 'REVISION_REQUIRED' : 'PENDING');

const field = 'h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm';
const btn = 'inline-flex h-7 w-[5.25rem] items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-semibold whitespace-nowrap disabled:opacity-50';
const range = (r: AiStudioLeaveRequest) => {
  if (r.startDate === r.endDate) return formatDay(r.startDate);
  const a = formatDay(r.startDate);
  const b = formatDay(r.endDate);
  return `${a.slice(-4) === b.slice(-4) ? a.slice(0, -5) : a} – ${b}`;
};
const kind = (r: AiStudioLeaveRequest) => (r.leaveType === 'HALF_DAY' ? `Half day (${r.halfDayShift === 'AFTERNOON' ? 'afternoon' : 'morning'})` : 'Full day');

const Actions: React.FC<{ r: AiStudioLeaveRequest; busy: boolean; onView: () => void; onApprove: () => void; onReject: () => void }> = ({ r, busy, onView, onApprove, onReject }) => (
  <div className="flex items-center gap-1.5">
    <button type="button" className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`} onClick={onView}>
      <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> View Details</button>
    {r.canDecide ? <>
      <button type="button" className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`} disabled={busy} onClick={onApprove} data-testid="leave-approve">
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Approve</button>
      <button type="button" className={`${btn} bg-rose-600 text-white hover:bg-rose-700`} disabled={busy} onClick={onReject} data-testid="leave-reject">
        <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Reject</button>
    </> : null}
  </div>
);

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex gap-3 py-1.5 text-sm"><dt className="w-28 shrink-0 text-slate-500">{label}</dt><dd className="min-w-0 break-words text-slate-900">{children}</dd></div>
);

const Details: React.FC<{ r: AiStudioLeaveRequest }> = ({ r }) => {
  const who = { TEAM_LEAD: r.teamLead, HR: r.hr, DEPARTMENT_HEAD: r.departmentHead };
  return (
    <div className="px-5 py-4 space-y-4" data-testid="leave-details">
      <dl className="divide-y divide-slate-100">
        <Row label="Employee">{r.employeeName}{r.designation ? ` · ${r.designation}` : ''}</Row>
        <Row label="Leave type">{kind(r)}</Row>
        <Row label="Dates">{range(r)} · {r.days} {r.days === 1 ? 'day' : 'days'}</Row>
        <Row label="Reason">{r.reason}</Row>
        {r.revisionNote ? <Row label="Asked to change">{r.revisionNote}</Row> : null}
        <Row label="Final status"><FinalPill s={r.status} /> <span className="ml-1 text-xs text-slate-500">{LEAVE_STATUS_LABEL[r.status]}</span></Row>
      </dl>
      <div>
        <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Approvals</h3>
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {STEPS.map(([k, label]) => {
            const d = who[k];
            return (
              <li key={k} className="flex items-start gap-3 px-3 py-2 text-sm">
                <span className="w-24 shrink-0 font-medium text-slate-700">{k === 'DEPARTMENT_HEAD' ? 'Department Head' : label}</span>
                <StepPill s={r.stageStatus?.[k]} who={label} name={d?.name} />
                <span className="min-w-0 break-words text-xs text-slate-600">{d?.name ?? ''}{d?.at ? ` · ${new Date(d.at).toLocaleString('en-IN')}` : ''}{d?.note ? ` - "${d.note}"` : ''}</span>
              </li>
            );
          })}
        </ul>
      </div>
      {r.timeline?.length ? (
        <div>
          <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">History</h3>
          <ol className="space-y-1 text-xs text-slate-600">
            {r.timeline.map((t, i) => <li key={i}>{new Date(t.at).toLocaleString('en-IN')} · {t.stage.replace(/_/g, ' ').toLowerCase()}{t.by ? ` (${t.by})` : ''}: {t.decision.toLowerCase().replace(/_/g, ' ')}{t.note ? ` - "${t.note}"` : ''}</li>)}
          </ol>
        </div>
      ) : null}
    </div>
  );
};

/** True from 1280px: the table has room for every column there; below it the same data is a list of cards. */
const useWide = () => {
  const q = '(min-width: 1280px)';
  const [wide, setWide] = useState(() => (typeof window.matchMedia === 'function' ? window.matchMedia(q).matches : true));
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
};

const EMPTY = { search: '', from: '', to: '', status: '' };

export const AiStudioLeave: React.FC = () => {
  const [f, setF] = useState(EMPTY);
  const [items, setItems] = useState<AiStudioLeaveRequest[] | null>(null);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<AiStudioLeaveRequest | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const wide = useWide();
  const load = useCallback(() => {
    aiStudioApi.leaveList({ search: f.search || undefined, from: f.from || undefined, to: f.to || undefined })
      .then(r => { setItems(r.items); setError(''); }, e => setError(errorMessage(e)));
  }, [f.search, f.from, f.to]);
  useEffect(load, [load]);
  const decide = async (r: AiStudioLeaveRequest, approve: boolean) => {
    setBusy(true);
    setError('');
    try { await hrApi.decideLeave(r.id, approve ? 'APPROVE' : 'REJECT', approve ? '' : note); setRejecting(null); setNote(''); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); load(); }
  };
  const count = useMemo(() => {
    const c = { all: items?.length ?? 0, PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const r of items ?? []) { const b = bucket(r.status); if (b === 'PENDING' || b === 'APPROVED' || b === 'REJECTED') c[b]++; }
    return c;
  }, [items]);
  const shown = useMemo(() => (items ?? []).filter(r => !f.status || bucket(r.status) === f.status), [items, f.status]);
  const view = items?.find(r => r.id === viewing) ?? null;
  const cards = [['', 'Total Requests', count.all, 'text-slate-900'], ['PENDING', 'Pending Approval', count.PENDING, 'text-amber-700'],
    ['APPROVED', 'Approved', count.APPROVED, 'text-emerald-700'], ['REJECTED', 'Rejected', count.REJECTED, 'text-rose-700']] as const;
  const act = (r: AiStudioLeaveRequest) => ({ r, busy, onView: () => setViewing(r.id), onApprove: () => void decide(r, true), onReject: () => { setRejecting(r); setNote(''); } });
  const filtered = Boolean(f.search || f.from || f.to || f.status);

  return (
    <div className="space-y-4 min-w-0" data-testid="ai-studio-leave">
      <div>
        <h2 className="text-lg font-extrabold text-slate-900">Leave Management</h2>
        <p className="text-sm text-slate-500">AI Studio leave requests. After the Team Lead approves, the Super Admin (Department Head) and HR decide at the same time; it is final when both approve.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="leave-summary">
        {cards.map(([key, label, n, tone]) => (
          <button key={label} type="button" onClick={() => setF({ ...f, status: key })} aria-pressed={f.status === key}
            className={`rounded-xl border bg-white px-4 py-3 text-left transition-colors hover:bg-slate-50 ${f.status === key ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200'}`}>
            <span className="block text-xs font-semibold text-slate-500">{label}</span>
            <span className={`block text-2xl font-extrabold ${tone}`}>{items === null ? '–' : n}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-5">
        <label className="col-span-2 text-xs font-semibold text-slate-600 md:col-span-1">Employee
          <input className={`${field} mt-1`} placeholder="Name" value={f.search} onChange={e => setF({ ...f, search: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">From
          <input type="date" className={`${field} mt-1`} value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">To
          <input type="date" className={`${field} mt-1`} value={f.to} min={f.from || undefined} onChange={e => setF({ ...f, to: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">Status
          <select className={`${field} mt-1`} value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>
            <option value="">All</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option><option value="REVISION_REQUIRED">Changes requested</option>
          </select></label>
        <button type="button" disabled={!filtered} onClick={() => setF(EMPTY)}
          className="col-span-2 h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 md:col-span-1">Clear Filters</button>
      </div>

      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

      {items === null ? <p className="rounded-xl border border-slate-200 bg-white px-3 py-4 text-sm text-slate-500" role="status">Loading…</p>
        : !shown.length ? <p className="rounded-xl border border-slate-200 bg-white px-3 py-4 text-sm text-slate-500">No leave requests match.</p>
          : wide ? (
            // Any scrolling stays inside this box; the page itself never scrolls sideways.
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-xs" data-testid="leave-table">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    {['Employee', 'Leave', 'Dates'].map(h => <th key={h} className="px-2.5 py-2 font-semibold whitespace-nowrap">{h}</th>)}
                    {['Team Lead', 'HR', 'Dept Head', 'Final'].map(h => <th key={h} className="px-1.5 py-2 text-center font-semibold whitespace-nowrap">{h}</th>)}
                    <th className="px-2.5 py-2 font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map(r => (
                    <tr key={r.id} data-testid="leave-row" className="align-middle hover:bg-slate-50/60">
                      <td className="px-2.5 py-1.5"><div className="font-semibold text-slate-900">{r.employeeName}</div><div className="text-[11px] text-slate-500">{r.designation ?? '-'}</div></td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap"><div>{kind(r)}</div><div className="text-[11px] text-slate-500">{r.days} {r.days === 1 ? 'day' : 'days'}</div></td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">{range(r)}</td>
                      {STEPS.map(([k, label]) => <td key={k} className="px-1.5 py-1.5 text-center"><StepPill s={r.stageStatus?.[k]} who={label} name={{ TEAM_LEAD: r.teamLead, HR: r.hr, DEPARTMENT_HEAD: r.departmentHead }[k]?.name} /></td>)}
                      <td className="px-1.5 py-1.5 text-center"><FinalPill s={r.status} /></td>
                      <td className="px-2.5 py-1.5"><Actions {...act(r)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2" data-testid="leave-cards">
              {shown.map(r => (
                <li key={r.id} data-testid="leave-row" className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="truncate font-semibold text-slate-900">{r.employeeName}</div><div className="text-xs text-slate-500">{r.designation ?? '-'}</div></div>
                    <FinalPill s={r.status} />
                  </div>
                  <div className="text-sm text-slate-700">{kind(r)} · {r.days} {r.days === 1 ? 'day' : 'days'}<div className="text-xs text-slate-500">{range(r)}</div></div>
                  <div className="grid grid-cols-3 gap-2 text-center text-[10px] font-semibold text-slate-500">
                    {STEPS.map(([k, label]) => <div key={k} className="space-y-1"><div>{label}</div><StepPill s={r.stageStatus?.[k]} who={label} name={{ TEAM_LEAD: r.teamLead, HR: r.hr, DEPARTMENT_HEAD: r.departmentHead }[k]?.name} /></div>)}
                  </div>
                  <Actions {...act(r)} />
                </li>
              ))}
            </ul>
          )}

      {view ? <SideDrawer title="Leave details" subtitle={`${view.employeeName} · ${range(view)}`} onClose={() => setViewing(null)}><Details r={view} /></SideDrawer> : null}
      {rejecting ? (
        <SideDrawer title="Reject leave" subtitle={`${rejecting.employeeName} · ${range(rejecting)}`} onClose={() => setRejecting(null)}>
          <div className="space-y-3 px-5 py-4">
            <label className="block text-xs font-semibold text-slate-700">Reason for rejecting (the employee sees it)
              <input className={`${field} mt-1`} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>
            <div className="flex gap-2">
              <button type="button" className={`${btn} bg-rose-600 text-white`} disabled={busy || note.trim().length < 3} onClick={() => void decide(rejecting, false)}>Reject</button>
              <button type="button" className={`${btn} border border-slate-200 bg-white text-slate-700`} onClick={() => setRejecting(null)}>Cancel</button>
            </div>
          </div>
        </SideDrawer>
      ) : null}
    </div>
  );
};

export default AiStudioLeave;
