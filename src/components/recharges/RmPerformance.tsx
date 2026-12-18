import React, { useEffect, useRef, useState } from 'react';
import type { RechargeReportFilters, RechargeReportStatus, RechargeRmPerformance, RechargeRmReportRow } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { rechargesApi } from '../../lib/api/endpoints';
import { Card, ErrorBanner, Field, Spinner, btn, inputCls, selectCls } from '../team-member/pipeline/shared';
import { rechargeMoney } from './rechargeParts';

const STATUS_LABEL: Record<RechargeReportStatus, string> = { PENDING: 'Pending', VERIFIED: 'Verified', COMPLETED: 'Completed', REJECTED: 'Rejected', NOT_RECEIVED: 'Not received' };
const NO_FILTERS: RechargeReportFilters = { rms: [], assignedRms: [], customers: [], departments: [] };
type Row = RechargeRmPerformance & Partial<RechargeRmReportRow>;
const cell = (amount?: number, count?: number) => (amount === undefined ? '-' : `${rechargeMoney(amount)} · ${count ?? 0}`);

/**
 * Recharges per Relationship Manager. The confirmed total is only the money Accounts confirmed (verified + completed), the GST counted once. Pending, rejected and
 * "not received" money is shown apart and is never added to it. Every figure is computed from the recharges on each read; nothing here credits a wallet or an incentive.
 * Before the report migration is run the older, smaller report is shown instead.
 */
export const RmPerformance: React.FC = () => {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [rm, setRm] = useState('');
  const [assignedRm, setAssignedRm] = useState('');
  const [customer, setCustomer] = useState('');
  const [department, setDepartment] = useState('');
  const [choices, setChoices] = useState<RechargeReportFilters>(NO_FILTERS);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);
  useEffect(() => { rechargesApi.reportFilters().then(setChoices).catch(() => setChoices(NO_FILTERS)); }, []);
  const load = () => {
    const mine = ++latest.current; // an answer to an older choice of filters must not replace the newer one
    const live = () => mine === latest.current;
    setError('');
    rechargesApi.report({ from, to, rm, assignedRm, kind, customer, department, status })
      .then(r => { if (live()) { setRows(r); setLegacy(false); } })
      .catch(e => rechargesApi.performance({ from, to, rm }).then(r => { if (live()) { setRows(r); setLegacy(true); } }).catch(() => { if (live()) setError(errorMessage(e)); }));
  };
  useEffect(load, [from, to, kind, status, rm, assignedRm, customer, department]); // eslint-disable-line react-hooks/exhaustive-deps
  const sum = (k: keyof Row) => (rows ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const filtered = Boolean(from || to || kind || status || rm || assignedRm || customer || department);
  const reset = () => { setFrom(''); setTo(''); setKind(''); setStatus(''); setRm(''); setAssignedRm(''); setCustomer(''); setDepartment(''); };
  const extra = !legacy;
  return (
    <div className="space-y-4" data-testid="rm-performance">
      <p className="text-xs text-slate-500">Counted only after Accounts confirms the payment (verified, and completed once the invoice is made). Pending, rejected and not-received recharges are shown separately and are not part of the totals.</p>
      {legacy && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status" data-testid="rm-legacy">The type, status, customer and department filters and the verified, completed, rejected and not-received columns need the latest database update. The date range and the confirmed totals still work.</p>}
      <Card className="p-3 sm:p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Field label="From date" htmlFor="rp-from"><input id="rp-from" type="date" className={inputCls} value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></Field>
          <Field label="To date" htmlFor="rp-to"><input id="rp-to" type="date" className={inputCls} value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></Field>
          <Field label="Type" htmlFor="rp-kind"><select id="rp-kind" className={`${selectCls} w-full`} value={kind} disabled={legacy} onChange={e => setKind(e.target.value)}><option value="">Panel and Message</option><option value="PANEL">Panel</option><option value="MESSAGE">Message</option></select></Field>
          <Field label="Status" htmlFor="rp-status"><select id="rp-status" className={`${selectCls} w-full`} value={status} disabled={legacy} onChange={e => setStatus(e.target.value)}><option value="">All</option>{(Object.keys(STATUS_LABEL) as RechargeReportStatus[]).map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></Field>
          <Field label="Relationship Manager" htmlFor="rp-rm"><select id="rp-rm" className={`${selectCls} w-full`} value={rm} onChange={e => setRm(e.target.value)}><option value="">All</option>{choices.rms.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          {extra && (choices.assignedRms?.length ?? 0) > 0 && <Field label="Customer's own Relationship Manager" htmlFor="rp-assigned"><select id="rp-assigned" className={`${selectCls} w-full`} value={assignedRm} onChange={e => setAssignedRm(e.target.value)}><option value="">All</option>{(choices.assignedRms ?? []).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
          <Field label="Customer" htmlFor="rp-customer"><select id="rp-customer" className={`${selectCls} w-full`} value={customer} disabled={legacy} onChange={e => setCustomer(e.target.value)}><option value="">All</option>{choices.customers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Customer's department" htmlFor="rp-department"><select id="rp-department" className={`${selectCls} w-full`} value={department} disabled={legacy} onChange={e => setDepartment(e.target.value)}><option value="">All</option>{choices.departments.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <div className="flex items-end"><button type="button" className={btn.secondary} onClick={reset} disabled={!filtered}>Clear filters</button></div>
        </div>
      </Card>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!rows && !error && <Spinner label="Loading the performance…" />}
      {rows && rows.length === 0 && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600" data-testid="rm-empty">{filtered ? 'No recharges match these filters.' : 'No recharges to show yet.'}</div>}
      {rows && rows.length > 0 && (
        <Card className="overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm" data-testid="rm-table">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="text-left px-3 py-2 font-semibold">Relationship Manager</th><th className="text-right px-3 py-2 font-semibold">Panel</th><th className="text-right px-3 py-2 font-semibold">Message</th>
                  <th className="text-right px-3 py-2 font-semibold">Total confirmed</th><th className="text-right px-3 py-2 font-semibold">Recharges</th><th className="text-right px-3 py-2 font-semibold">Pending (not counted)</th>
                  {extra && <><th className="text-right px-3 py-2 font-semibold">Verified</th><th className="text-right px-3 py-2 font-semibold">Completed</th><th className="text-right px-3 py-2 font-semibold">Rejected</th><th className="text-right px-3 py-2 font-semibold">Not received</th><th className="text-right px-3 py-2 font-semibold" title="Confirmed recharges this person handled for a customer whose own Relationship Manager is someone else">For colleagues' customers</th></>}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(r => (
                  <tr key={r.rmId} data-testid="rm-row">
                    <td className="px-3 py-2 font-medium text-slate-900">{r.rmName}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{rechargeMoney(r.panelAmount)} <span className="text-xs text-slate-500">· {r.panelCount}</span></td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{rechargeMoney(r.messageAmount)} <span className="text-xs text-slate-500">· {r.messageCount}</span></td>
                    <td className="px-3 py-2 text-right whitespace-nowrap font-bold">{rechargeMoney(r.totalAmount)}{r.gstAmount !== undefined && Number(r.gstAmount) > 0 && <span className="block text-[10px] font-normal text-slate-500">incl. GST {rechargeMoney(r.gstAmount)}</span>}</td>
                    <td className="px-3 py-2 text-right">{r.totalCount}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap text-slate-500">{rechargeMoney(r.pendingAmount)} · {r.pendingCount}</td>
                    {extra && <>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-slate-600">{cell(r.verifiedAmount, r.verifiedCount)}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-slate-600">{cell(r.completedAmount, r.completedCount)}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-rose-700">{cell(r.rejectedAmount, r.rejectedCount)}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-slate-500">{cell(r.notReceivedAmount, r.notReceivedCount)}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-slate-600" data-testid="rm-covered">{cell(r.coveredAmount, r.coveredCount)}</td></>}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 font-bold text-slate-900"><tr><td className="px-3 py-2">All</td><td className="px-3 py-2 text-right">{rechargeMoney(sum('panelAmount'))} · {sum('panelCount')}</td><td className="px-3 py-2 text-right">{rechargeMoney(sum('messageAmount'))} · {sum('messageCount')}</td>
                <td className="px-3 py-2 text-right">{rechargeMoney(sum('totalAmount'))}</td><td className="px-3 py-2 text-right">{sum('totalCount')}</td><td className="px-3 py-2 text-right text-slate-500">{rechargeMoney(sum('pendingAmount'))} · {sum('pendingCount')}</td>
                {extra && <><td className="px-3 py-2 text-right">{cell(sum('verifiedAmount'), sum('verifiedCount'))}</td><td className="px-3 py-2 text-right">{cell(sum('completedAmount'), sum('completedCount'))}</td>
                  <td className="px-3 py-2 text-right">{cell(sum('rejectedAmount'), sum('rejectedCount'))}</td><td className="px-3 py-2 text-right">{cell(sum('notReceivedAmount'), sum('notReceivedCount'))}</td><td className="px-3 py-2 text-right">{(rows ?? []).some(r => r.coveredAmount !== undefined) ? cell(sum('coveredAmount'), sum('coveredCount')) : '-'}</td></>}</tr></tfoot>
            </table>
          </div>
          <ul className="md:hidden divide-y divide-slate-100">
            {rows.map(r => (
              <li key={r.rmId} className="p-3 space-y-1" data-testid="rm-card">
                <div className="font-semibold text-slate-900 break-words">{r.rmName}</div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div><div className="text-slate-500">Panel</div><div className="font-semibold">{rechargeMoney(r.panelAmount)} · {r.panelCount}</div></div>
                  <div><div className="text-slate-500">Message</div><div className="font-semibold">{rechargeMoney(r.messageAmount)} · {r.messageCount}</div></div>
                  <div><div className="text-slate-500">Total confirmed</div><div className="font-extrabold">{rechargeMoney(r.totalAmount)} · {r.totalCount}</div></div>
                  <div><div className="text-slate-500">Pending (not counted)</div><div>{rechargeMoney(r.pendingAmount)} · {r.pendingCount}</div></div>
                  {extra && <>
                    <div><div className="text-slate-500">Verified</div><div>{cell(r.verifiedAmount, r.verifiedCount)}</div></div>
                    <div><div className="text-slate-500">Completed</div><div>{cell(r.completedAmount, r.completedCount)}</div></div>
                    <div><div className="text-slate-500">Rejected</div><div className="text-rose-700">{cell(r.rejectedAmount, r.rejectedCount)}</div></div>
                    <div><div className="text-slate-500">Not received</div><div>{cell(r.notReceivedAmount, r.notReceivedCount)}</div></div>
                    <div className="col-span-2"><div className="text-slate-500">For colleagues' customers</div><div>{cell(r.coveredAmount, r.coveredCount)}</div></div></>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
};
