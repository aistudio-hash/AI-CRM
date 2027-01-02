import React, { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { PayrollDay, SalaryWallet as SalaryWalletData } from '../../../shared/contracts';
import { ApiError, errorMessage } from '../../lib/api/client';
import { payrollApi } from '../../lib/api/endpoints';
import { WALLET_LOCKED_EVENT } from '../../lib/wallet';
import { officeToday } from '../../lib/payouts';
import { btn, Card, ErrorBanner, Pill, selectCls, Spinner } from '../team-member/pipeline/shared';
import { DayTable, dayCount, Employment, Figure, fmtDate, monthName, pay, saveBase64Pdf, thisMonth } from './payrollShared';

/**
 * Wallet > Salary: the employee's own salary, apart from incentives and never withdrawable. Everything comes from the database for the signed-in person.
 * `fallback` (the expected salary of the HR record) stays until payroll is switched on, and while the server or the database does not have it yet.
 */
export const SalaryWallet: React.FC<{ fallback: React.ReactNode }> = ({ fallback }) => {
  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState<SalaryWalletData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const load = React.useCallback(() => {
    const mine = ++seq.current;
    setError(null);
    payrollApi.mine(month).then(d => { if (mine === seq.current) setData(d); }, e => {
      if (mine !== seq.current) return;
      // the PIN's fifteen minutes are over: the Wallet asks for it again, as on its other tabs
      if (e instanceof ApiError && e.code === 'FORBIDDEN' && /Wallet PIN/.test(e.message)) window.dispatchEvent(new Event(WALLET_LOCKED_EVENT));
      if (e instanceof ApiError && (e.code === 'SERVICE_UNAVAILABLE' || e.code === 'NOT_FOUND')) setMissing(true); else setError(errorMessage(e));
    });
  }, [month]);
  useEffect(load, [load]);

  if (missing || (data && !data.active)) return <>{fallback}</>;
  if (!data) return error ? <ErrorBanner message={error} onRetry={load} /> : <Spinner />;
  if (!data.active) return null;
  const { statement: s, person, paidLeave } = data;
  const months: string[] = [];
  for (let m = thisMonth(); m >= data.startMonth && months.length < 36;) {
    months.push(m);
    const d = new Date(`${m}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); m = d.toISOString().slice(0, 10);
  }
  const download = async () => {
    setBusy(true); setError(null);
    try { saveBase64Pdf(await payrollApi.mineStatement(s.month)); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4" data-testid="salary-wallet">
      {error && <ErrorBanner message={error} onRetry={load} />}
      <section aria-label="My Salary Wallet" className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-bold text-slate-900">My Salary Wallet</h2><Employment p={person} /></div>
            <p className="mt-3 text-xs font-semibold text-slate-500">{s.payable !== s.attendanceSalary ? 'Payable salary' : 'Attendance-adjusted monthly salary'}</p>
            <p className="text-3xl font-extrabold tabular-nums text-slate-900" data-testid="salary-payable">{pay(s.payable)}</p>
            <p className="mt-1 text-xs text-slate-600">{s.finalised ? 'Final for the month.' : <>Earned so far: <b className="tabular-nums text-slate-900" data-testid="salary-earned">{pay(s.earnedToDate)}</b>{s.pendingAmount > 0 && <> · {pay(s.pendingAmount)} waits for HR’s verification</>}</>}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Month" className={selectCls} value={s.month} onChange={e => setMonth(e.target.value)}>{months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select>
            <button type="button" className={btn.secondary} onClick={() => void download()} disabled={busy}><Download className="w-3.5 h-3.5" aria-hidden /> {busy ? 'Preparing…' : 'Download salary statement'}</button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Pill tone={s.finalised ? 'green' : 'slate'}>Payroll: {s.finalised ? 'finalised' : 'not finalised'}</Pill>
          <Pill tone={s.payment ? 'green' : 'slate'}>{s.payment ? `Paid on ${fmtDate(s.payment.paidOn)}` : 'Not paid yet'}</Pill>
          {!s.finalised && s.pendingVerification > 0 && <Pill tone="orange">{s.pendingVerification} day{s.pendingVerification === 1 ? '' : 's'} to verify by HR</Pill>}
        </div>
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          <Figure label="Configured salary" value={pay(s.monthlySalary)} hint={s.salaryRevised ? 'Revised during the month' : s.eligibleSalary !== s.monthlySalary ? `${pay(s.eligibleSalary)} for ${s.employedDays} days` : undefined} />
          <Figure label="Calendar days" value={s.calendarDays} />
          <Figure label="Per-day salary" value={pay(s.perDay)} />
          <Figure label="Half-day salary" value={pay(s.halfDay)} />
          <Figure label="Full working days" value={s.fullDays} />
          <Figure label="Paid Sundays / weekly offs" value={s.paidWeeklyOffs} />
          <Figure label="Paid holidays" value={s.paidHolidays} />
          <Figure label="Paid leave days" value={dayCount(Number(s.paidLeaveDays) + s.statutoryLeaveDays)} />
          <Figure label="Half days" value={s.halfDays} />
          <Figure label="Unpaid leave and absence" value={dayCount(s.unpaidDays)} />
          <Figure label="Sandwich days" value={s.sandwichDays} hint={s.sandwichCandidates > 0 ? `${s.sandwichCandidates} possible, not deducted` : undefined} />
          <Figure label="Late arrivals" value={s.lateArrivals} hint="No deduction" />
          <Figure label="Total deductions" value={pay(s.deductions.total)} tone={s.deductions.total > 0 ? 'bad' : 'plain'} testId="salary-deductions" />
          <Figure label="Late deductions" value={pay(0)} />
        </div>
        {data.adjustmentItems.length > 0 && (
          <dl className="mt-4 rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
            {data.adjustmentItems.map((a, i) => <div key={i} className="flex justify-between gap-3 px-3 py-2"><dt className="text-slate-600">{a.description}</dt><dd className="font-semibold tabular-nums">{pay(a.amount)}</dd></div>)}
          </dl>
        )}
      </section>
      <Card className="p-4">
        <h3 className="text-sm font-bold text-slate-900">Monthly paid leave balance</h3>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <Figure label="Allocated" value={dayCount(paidLeave.creditedThisMonth)} /><Figure label="Used" value={dayCount(paidLeave.usedThisMonth)} /><Figure label="Available" value={dayCount(paidLeave.available)} tone="strong" />
        </div>
        <p className="mt-2 text-xs text-slate-600">
          {person.employment.status === 'FULL_TIME' ? `Confirmed from ${fmtDate(person.employment.confirmedFrom)}.` : 'The additional paid leaves start once six months are completed and HR has confirmed you.'}
          {paidLeave.policy.expireAtMonthEnd && ' Unused days of a month expire at its end.'}
        </p>
      </Card>
      <DailyHistory key={s.month} month={s.month} days={data.days} start={data.startMonth} />
      <Card className="overflow-hidden">
        <h3 className="p-4 text-sm font-bold text-slate-900 border-b border-slate-100">Salary statements</h3>
        {data.history.length === 0 ? <p className="p-4 text-xs text-slate-500">No finalised month yet.</p> : (
          <ul className="divide-y divide-slate-100 text-xs">{data.history.map(h => (
            <li key={h.month} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => setMonth(h.month)}>{monthName(h.month)}</button>
              <span className="flex items-center gap-3"><b className="tabular-nums text-slate-900">{pay(h.payable)}</b><Pill tone={h.paidOn ? 'green' : 'slate'}>{h.paidOn ? `Paid ${fmtDate(h.paidOn)}` : 'Not paid yet'}</Pill></span>
            </li>))}</ul>
        )}
      </Card>
    </div>
  );
};

type Range = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
const shift = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const DailyHistory: React.FC<{ month: string; days: PayrollDay[]; start: string }> = ({ month, days, start }) => {
  const [range, setRange] = useState<Range>('MONTHLY');
  const last = days[days.length - 1]?.date ?? month;
  const today = officeToday() < last ? officeToday() : last;
  const [day, setDay] = useState(today);
  const [from, setFrom] = useState(month);
  const [to, setTo] = useState(today);
  const [custom, setCustom] = useState<PayrollDay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (range !== 'CUSTOM' || !from || !to || from > to) return;
    let live = true;
    setCustom(null); setError(null);
    payrollApi.mineDays(from, to).then(d => { if (live) setCustom(d); }, e => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [range, from, to]);
  const monday = shift(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  const shown = range === 'CUSTOM' ? custom : range === 'DAILY' ? days.filter(d => d.date === day) : range === 'WEEKLY' ? days.filter(d => d.date >= monday && d.date <= shift(monday, 6)) : days;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 p-4 border-b border-slate-100">
        <h3 className="text-sm font-bold text-slate-900 mr-auto">Daily salary history</h3>
        <select aria-label="Period" className={selectCls} value={range} onChange={e => setRange(e.target.value as Range)}>
          <option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option><option value="CUSTOM">Custom dates</option>
        </select>
        {(range === 'DAILY' || range === 'WEEKLY') && <input type="date" aria-label={range === 'DAILY' ? 'Day' : 'A day of the week'} className={selectCls} value={day} min={month} max={last} onChange={e => e.target.value && setDay(e.target.value)} />}
        {range === 'CUSTOM' && <>
          <input type="date" aria-label="From date" className={selectCls} value={from} min={start} max={to} onChange={e => setFrom(e.target.value)} />
          <input type="date" aria-label="To date" className={selectCls} value={to} min={from} max={officeToday()} onChange={e => setTo(e.target.value)} />
        </>}
      </div>
      {error ? <div className="p-4"><ErrorBanner message={error} /></div> : shown === null ? <Spinner /> : shown.length === 0 ? <p className="p-4 text-xs text-slate-500">No days in this period.</p> : <DayTable days={shown} money />}
      <p className="p-3 text-[11px] text-slate-500 border-t border-slate-100">Each day is shown rounded to the paisa; the month is added up exactly and rounded once, so the days can differ from the total by a few paise.</p>
    </Card>
  );
};
