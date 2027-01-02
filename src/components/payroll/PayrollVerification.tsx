import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import type { PayrollDay, PayrollDayClassification, PayrollHrEmployee, PayrollHrMonth, PayrollHrRow } from '../../../shared/contracts';
import { PAYROLL_BATCH, payrollCorrectionSchema, payrollDayReviewSchema } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { payrollApi } from '../../lib/api/endpoints';
import { btn, Card, Dialog, ErrorBanner, Field, inputCls, Pill, Spinner, useDebounced } from '../team-member/pipeline/shared';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { HrPageHeader } from '../hr/hrUi';
import { Paged } from '../common/Paged';
import { BLOCKER, clockInput, DayTable, dayCount, Employment, Figure, fmtDate, fmtWeekday, monthName, PayrollFilters, PayrollStateNotice, thisMonth } from './payrollShared';

/** HR > Attendance & Payroll Verification. Days and decisions only: the server sends HR no salary amount at all. */
const ready = (r: PayrollHrRow) => !r.finalised && !r.verified && !r.self && r.blockers.length === 0;

export const PayrollVerification: React.FC = () => {
  const [month, setMonth] = useState(thisMonth());
  const [dept, setDept] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [only, setOnly] = useState<'ALL' | 'ATTENTION' | 'TO_VERIFY' | 'VERIFIED'>('ALL');
  const [data, setData] = useState<PayrollHrMonth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setError(null);
    payrollApi.hrMonth({ month, departmentId: dept || undefined, search: q || undefined }).then(d => { if (mine === seq.current) setData(d); }, e => { if (mine === seq.current) setError(errorMessage(e)); });
  }, [month, dept, q]);
  useEffect(load, [load]);

  const items = data?.items ?? [];
  const attention = (r: PayrollHrRow) => !r.finalised && r.blockers.some(b => b !== 'MONTH_RUNNING');
  const shown = items.filter(r => only === 'ALL' || (only === 'ATTENTION' ? attention(r) : only === 'TO_VERIFY' ? ready(r) : r.verified || r.finalised));
  const toVerify = items.filter(ready);
  const verify = async (ids: string[]) => {
    if (!(await confirmAction({ title: `Verify the attendance of ${ids.length} employee${ids.length === 1 ? '' : 's'}?`, description: `${monthName(month)}: Accounts can then finalise the salary. A later attendance change asks for verification again.`, confirmLabel: 'Verify' }))) return;
    setBusy(true);
    try {
      const r = await inBatchesSum(ids, month);
      toast.success(`${r.verified} verified${r.skipped ? `, ${r.skipped} still wait for something` : ''}.`);
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); load(); }
  };
  return (
    <section className="space-y-4" aria-label="Attendance and payroll verification" data-testid="payroll-hr">
      <HrPageHeader as="h2" icon={ClipboardCheck} title="Attendance & Payroll Verification" subtitle="Check each employee’s month, settle the days that need a decision, then verify it for Accounts."
        actions={<button type="button" className={btn.primary} disabled={busy || toVerify.length === 0} onClick={() => void verify(toVerify.map(r => r.profileId))}>{busy ? 'Verifying…' : `Verify all ready (${toVerify.length})`}</button>} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {data && <PayrollStateNotice s={data.settings} />}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Figure label="Employees" value={items.length} /><Figure label="Need attention" value={items.filter(attention).length} tone={items.some(attention) ? 'bad' : 'plain'} />
          <Figure label="Ready to verify" value={toVerify.length} /><Figure label="Verified" value={items.filter(r => r.verified || r.finalised).length} tone="strong" />
        </div>
      )}
      <Card className="overflow-hidden">
        <PayrollFilters month={month} onMonth={setMonth} departments={data?.departments ?? []} departmentId={dept} onDepartment={setDept} search={search} onSearch={setSearch}>
          <select aria-label="Show" className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700" value={only} onChange={e => setOnly(e.target.value as typeof only)}>
            <option value="ALL">Everybody</option><option value="ATTENTION">Needs attention</option><option value="TO_VERIFY">Ready to verify</option><option value="VERIFIED">Verified</option>
          </select>
        </PayrollFilters>
        {!data ? (error ? null : <Spinner />) : shown.length === 0 ? <p className="p-8 text-center text-xs text-slate-500">Nobody matches.</p> : (
          <Paged items={shown} pageSize={25} noun="employees">{rows => (
            <div className="overflow-x-auto"><table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 text-left"><tr>
                {['Employee', 'Confirmation', 'Full', 'Half', 'Late', 'Paid leave', 'Unpaid', 'Sandwich', 'Leave balance', 'Verification', ''].map(h => <th key={h} scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{rows.map(r => (
                <tr key={r.profileId} data-testid="payroll-hr-row">
                  <td className="px-3 py-2.5 min-w-[11rem]"><p className="font-semibold text-slate-900">{r.name}</p><p className="text-slate-500">{r.employeeCode} · {r.department ?? '–'}</p></td>
                  <td className="px-3 py-2.5"><Employment p={r} />{r.employment.confirmedFrom && <p className="mt-0.5 text-slate-500 whitespace-nowrap">from {fmtDate(r.employment.confirmedFrom)}</p>}</td>
                  <td className="px-3 py-2.5 tabular-nums">{r.fullDays}</td><td className="px-3 py-2.5 tabular-nums">{r.halfDays}</td><td className="px-3 py-2.5 tabular-nums">{r.lateArrivals}</td>
                  <td className="px-3 py-2.5 tabular-nums">{dayCount(Number(r.paidLeaveDays) + r.statutoryLeaveDays)}</td><td className="px-3 py-2.5 tabular-nums">{dayCount(r.unpaidDays)}</td>
                  <td className="px-3 py-2.5 tabular-nums">{r.sandwichDays}{r.sandwichCandidates > 0 && <span className="text-orange-700"> +{r.sandwichCandidates}?</span>}</td>
                  <td className="px-3 py-2.5 tabular-nums">{dayCount(r.paidLeave.available)}</td>
                  <td className="px-3 py-2.5">{r.finalised ? <Pill tone="green">Finalised</Pill> : r.verified ? <Pill tone="green">Verified</Pill> : r.blockers.length ? <ul className="space-y-0.5 text-orange-800">{r.blockers.map(b => <li key={b}>{BLOCKER[b]}{b === 'ATTENDANCE_PENDING' ? ` (${r.pendingVerification})` : ''}</li>)}</ul> : <Pill tone="indigo">{r.verificationOutdated ? 'Changed: verify again' : 'Ready'}</Pill>}</td>
                  <td className="px-3 py-2.5 text-right"><button type="button" className={btn.secondary} onClick={() => setOpen(r.profileId)}>Review</button></td>
                </tr>))}</tbody>
            </table></div>
          )}</Paged>
        )}
      </Card>
      {open && <EmployeeReview id={open} month={month} onVerify={id => verify([id])} onClose={() => { setOpen(null); load(); }} />}
    </section>
  );
};
async function inBatchesSum(ids: string[], month: string) {
  let verified = 0; let skipped = 0;
  for (let i = 0; i < ids.length; i += PAYROLL_BATCH) { const r = await payrollApi.verify(month, ids.slice(i, i + PAYROLL_BATCH)); verified += r.verified ?? 0; skipped += r.skipped.length; }
  return { verified, skipped };
}

type Act = { kind: 'day' | 'sandwich'; day: PayrollDay } | { kind: 'last-day' };
const EmployeeReview: React.FC<{ id: string; month: string; onVerify: (id: string) => Promise<void>; onClose: () => void }> = ({ id, month, onVerify, onClose }) => {
  const [d, setD] = useState<PayrollHrEmployee | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [act, setAct] = useState<Act | null>(null);
  const load = useCallback(() => { payrollApi.hrEmployee(id, month).then(setD, e => setError(errorMessage(e))); }, [id, month]);
  useEffect(load, [load]);
  const canAct = d && !d.finalised && !d.self;
  return (
    <Dialog title={d ? `${d.name}: ${monthName(month)}` : 'Attendance'} description={d ? `${d.employeeCode} · ${d.department ?? ''} · ${d.designation} · joined ${fmtDate(d.joiningDate)}${d.lastWorkingDay ? ` · last day ${fmtDate(d.lastWorkingDay)}` : ''}` : undefined} onClose={onClose} wide>
      {error && <ErrorBanner message={error} />}
      {!d ? !error && <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2"><Employment p={d} />{d.verified && <Pill tone="green">Verified{d.verifiedBy ? ` by ${d.verifiedBy}` : ''}</Pill>}
            {canAct && <button type="button" className={`${btn.secondary} ml-auto`} onClick={() => setAct({ kind: 'last-day' })}>Last working day</button>}
            {canAct && ready(d) && <button type="button" className={btn.primary} onClick={() => void onVerify(id).then(load)}>Verify this month</button>}</div>
          {d.self && <p className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">This is your own attendance: another HR member or the Managing Director verifies it.</p>}
          {d.finalised && <p className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">Accounts finalised this month. A later change goes through a payroll adjustment.</p>}
          {act && act.kind !== 'last-day' ? <DayForm key={act.day.date + act.kind} id={id} act={act} sandwichOn={d.sandwichEnabled} onCancel={() => setAct(null)} onDone={x => { setD(x); setAct(cur => (cur === act ? null : cur)); }} />
            : act ? <LastDayForm id={id} current={d.lastWorkingDay} onCancel={() => setAct(null)} onDone={() => { setAct(null); load(); }} /> : null}
          <DayTable days={d.days} money={false} action={canAct ? x => {
            if (x.sandwich === 'CANDIDATE' || x.sandwich === 'APPROVED' || x.sandwich === 'REJECTED') return <button type="button" className={btn.secondary} onClick={() => setAct({ kind: 'sandwich', day: x })}>{x.sandwich === 'CANDIDATE' ? 'Decide' : 'Change'}</button>;
            return ['UPCOMING', 'NOT_STARTED', 'IN_PROGRESS', 'WEEKLY_OFF', 'HOLIDAY', 'NOT_JOINED', 'NOT_EMPLOYED', 'PAID_LEAVE'].includes(x.status) ? null
              : <button type="button" className={btn.secondary} onClick={() => setAct({ kind: 'day', day: x })}>{x.issue ? 'Verify' : 'Correct'}</button>;
          } : undefined} />
        </div>
      )}
    </Dialog>
  );
};

const CLASS: { id: PayrollDayClassification; label: string }[] = [
  { id: 'FULL_DAY', label: 'Full day (100%)' }, { id: 'HALF_DAY', label: 'Half day (50%)' }, { id: 'UNPAID_ABSENCE', label: 'Unpaid absence (0%)' }, { id: 'STATUTORY_LEAVE', label: 'Statutory paid leave (100%)' }
];
const DayForm: React.FC<{ id: string; act: { kind: 'day' | 'sandwich'; day: PayrollDay }; sandwichOn: boolean; onCancel: () => void; onDone: (d: PayrollHrEmployee) => void }> = ({ id, act, sandwichOn, onCancel, onDone }) => {
  const { day } = act;
  const [mode, setMode] = useState<'class' | 'punch'>('class');
  const [cls, setCls] = useState<PayrollDayClassification>('FULL_DAY');
  const [pin, setPin] = useState(clockInput(day.punchIn) || '10:00');
  const [pout, setPout] = useState(clockInput(day.punchOut) || '19:00');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the form opens above the days: brought into view when its button was further down
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const run = async (send: () => Promise<PayrollHrEmployee>) => {
    if (reason.trim().length < 5) { setError('Give the reason (at least 5 characters).'); return; }
    setBusy(true); setError(null);
    try { onDone(await send()); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const p = mode === 'class' ? payrollDayReviewSchema.safeParse({ day: day.date, classification: cls, reason }) : payrollCorrectionSchema.safeParse({ day: day.date, punchIn: pin, punchOut: pout || null, reason });
    if (!p.success) { setError(p.error.issues[0]?.message ?? 'Check the values.'); return; }
    void run(() => ('classification' in p.data ? payrollApi.reviewDay(id, p.data) : payrollApi.correctAttendance(id, p.data)));
  };
  return (
    <form ref={box} onSubmit={save} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-3 text-xs" noValidate aria-label={`Decision for ${fmtWeekday(day.date)}`}>
      <p className="font-bold text-slate-900">{fmtWeekday(day.date)}{act.kind === 'sandwich' ? ': unpaid leave on both sides' : ''}</p>
      {error && <ErrorBanner message={error} />}
      {act.kind === 'day' && <>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-1.5"><input type="radio" checked={mode === 'class'} onChange={() => setMode('class')} /> Decide how the day counts</label>
          <label className="flex items-center gap-1.5"><input type="radio" checked={mode === 'punch'} onChange={() => setMode('punch')} /> Correct the punch times</label>
        </div>
        {mode === 'class' ? <Field label="The day counts as" htmlFor="pv-class"><select id="pv-class" className={inputCls} value={cls} onChange={e => setCls(e.target.value as PayrollDayClassification)}>{CLASS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
          : <div className="grid grid-cols-2 gap-3"><Field label="Punch in" htmlFor="pv-in"><input id="pv-in" type="time" className={inputCls} value={pin} onChange={e => setPin(e.target.value)} /></Field><Field label="Punch out" htmlFor="pv-out"><input id="pv-out" type="time" className={inputCls} value={pout} onChange={e => setPout(e.target.value)} /></Field></div>}
      </>}
      <Field label="Reason (kept with the decision; the employee sees it)" required htmlFor="pv-reason"><input id="pv-reason" className={inputCls} value={reason} maxLength={400} onChange={e => setReason(e.target.value)} /></Field>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Cancel</button>
        {act.kind === 'sandwich' ? <>
          <button type="button" className={btn.secondary} disabled={busy} onClick={() => void run(() => payrollApi.decideSandwich(id, { day: day.date, approve: false, reason }))}>Keep the off days paid</button>
          <button type="button" className={btn.danger} disabled={busy || !sandwichOn} title={sandwichOn ? undefined : 'The sandwich policy is not switched on'} onClick={() => void run(() => payrollApi.decideSandwich(id, { day: day.date, approve: true, reason }))}>Apply sandwich leave</button>
        </> : <button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}
      </div>
    </form>
  );
};

const LastDayForm: React.FC<{ id: string; current: string | null; onCancel: () => void; onDone: () => void }> = ({ id, current, onCancel, onDone }) => {
  const [day, setDay] = useState(current ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await payrollApi.setLastDay(id, { day: day || null, reason }); onDone(); } catch (x) { setError(errorMessage(x)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-3 text-xs" noValidate>
      {error && <ErrorBanner message={error} />}
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Last working day (empty: still employed)" htmlFor="pl-last"><input id="pl-last" type="date" className={inputCls} value={day} onChange={e => setDay(e.target.value)} /></Field>
        <Field label="Reason" required htmlFor="pl-why"><input id="pl-why" className={inputCls} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></Field>
      </div>
      <div className="flex justify-end gap-2"><button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Cancel</button><button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
    </form>
  );
};
