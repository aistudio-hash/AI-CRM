import React from 'react';
import type { PayrollBlocker, PayrollDay, PayrollDayStatus, PayrollIssue, PayrollPerson, PayrollSettings } from '../../../shared/contracts';
import { Pill, selectCls, type Tone } from '../team-member/pipeline/shared';
import { officeToday } from '../../lib/payouts';

/** The words, formats and small pieces shared by the salary screens (Accounts, the Super Admin, HR and the employee's Salary Wallet; docs/SALARY_PAYROLL.md). */
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pay = (n: number | null | undefined) => (n === null || n === undefined ? '–' : inr.format(Number(n)));
export const dayCount = (n: number | null | undefined) => String(Number(n ?? 0));
const local = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' });
export const fmtDate = (iso: string | null | undefined) => (iso ? local(iso, { day: '2-digit', month: 'short', year: 'numeric' }) : '–');
export const fmtWeekday = (iso: string) => local(iso, { weekday: 'short', day: '2-digit', month: 'short' });
export const monthName = (iso: string) => local(iso, { month: 'long', year: 'numeric' });
export const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '–');
/** HH:MM in India, for a time input. */
export const clockInput = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '');
export const thisMonth = () => `${officeToday().slice(0, 7)}-01`;

export const DAY_STATUS: Record<PayrollDayStatus, { label: string; tone: Tone }> = {
  FULL_DAY: { label: 'Full day', tone: 'green' }, LATE: { label: 'Late arrival', tone: 'orange' }, HALF_DAY: { label: 'Half day', tone: 'orange' },
  PAID_LEAVE: { label: 'Paid leave', tone: 'indigo' }, HALF_PAID_LEAVE: { label: 'Half-day paid leave, no punch-in', tone: 'orange' }, STATUTORY_LEAVE: { label: 'Statutory leave', tone: 'indigo' },
  UNPAID_LEAVE: { label: 'Unpaid leave', tone: 'red' }, ABSENT: { label: 'Absent', tone: 'red' }, WEEKLY_OFF: { label: 'Paid weekly off', tone: 'slate' }, HOLIDAY: { label: 'Paid holiday', tone: 'slate' },
  SANDWICH_LEAVE: { label: 'Sandwich leave', tone: 'red' }, HR_VERIFICATION: { label: 'HR verification required', tone: 'orange' }, IN_PROGRESS: { label: 'In progress', tone: 'slate' },
  NOT_STARTED: { label: 'Not punched in yet', tone: 'slate' }, UPCOMING: { label: 'Upcoming', tone: 'slate' }, NOT_JOINED: { label: 'Before joining', tone: 'slate' }, NOT_EMPLOYED: { label: 'After last day', tone: 'slate' }
};
export const ISSUE: Record<PayrollIssue, string> = {
  MISSING_PUNCH_OUT: 'No punch-out', LEAVE_BUT_PUNCHED_IN: 'On approved leave, but punched in', PUNCH_IN_AFTER_3PM: 'Punched in after 3 PM', LEFT_EARLY: 'Left before the day or half day was complete',
  CORRECTION_WAITING: 'Attendance correction waiting for a decision', LEAVE_WAITING: 'Leave request waiting for approval'
};
export const BLOCKER: Record<PayrollBlocker, string> = {
  SALARY_NOT_SET: 'Salary not set for every day', LAST_DAY_MISSING: 'Last working day missing', ATTENDANCE_PENDING: 'Attendance to verify', SANDWICH_PENDING: 'Sandwich day to decide',
  SANDWICH_WAITING: 'Waiting for the day after the holiday', MONTH_RUNNING: 'Month still running', HR_NOT_VERIFIED: 'HR has not verified', ADJUSTMENT_PENDING: 'Adjustment waiting for approval',
  NEGATIVE_PAYABLE: 'Payable is below zero', OWN_ATTENDANCE: 'Your own attendance: another HR member verifies it'
};
export const EMPLOYMENT: Record<PayrollPerson['employment']['status'], { label: string; tone: Tone }> = {
  FULL_TIME: { label: 'Confirmed', tone: 'green' }, CONFIRMATION_PENDING: { label: 'Confirmation pending', tone: 'orange' }, PROBATION: { label: 'Probation', tone: 'indigo' },
  NOT_CONFIRMED: { label: 'Not confirmed', tone: 'red' }, UNKNOWN: { label: 'Not recorded', tone: 'slate' }
};
export const Employment: React.FC<{ p: Pick<PayrollPerson, 'employment'> }> = ({ p }) => <Pill tone={EMPLOYMENT[p.employment.status].tone}>{EMPLOYMENT[p.employment.status].label}</Pill>;

/** Why a day earned less (or is waiting), in words. */
export function dayReason(d: PayrollDay): string {
  const parts = [
    d.issue ? ISSUE[d.issue] : null,
    d.status === 'SANDWICH_LEAVE' ? 'Unpaid leave on both sides of the off day' : d.sandwich === 'CANDIDATE' ? 'Possible sandwich leave: HR decides' : d.sandwich === 'REJECTED' ? 'Sandwich leave checked: not applied' : null,
    d.status === 'HALF_DAY' && Number(d.units) < 1 ? 'Half of the day' : null,
    d.status === 'HOLIDAY' ? d.holiday : null,
    d.reviewed && d.note ? `HR: ${d.note}` : null
  ].filter(Boolean);
  return parts.join(' · ');
}

/** Every calendar day of the range, Sundays and holidays too. `money` off for HR. A table on a wide screen, cards on a phone. */
export const DayTable: React.FC<{ days: PayrollDay[]; money: boolean; action?: (d: PayrollDay) => React.ReactNode }> = ({ days, money, action }) => (
  <>
    <div className="hidden md:block overflow-x-auto">
      <table className="w-full text-xs" data-testid="payroll-days">
        <thead className="bg-slate-50 text-slate-500 text-left"><tr>
          {['Date', 'Status', 'Punch in', 'Punch out'].map(h => <th key={h} scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">{h}</th>)}
          {money && ['Salary earned', 'Deduction'].map(h => <th key={h} scope="col" className="px-3 py-2 font-semibold text-right whitespace-nowrap">{h}</th>)}
          <th scope="col" className="px-3 py-2 font-semibold">Reason</th>{action && <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>}
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {days.map(d => (
            <tr key={d.date} data-testid="payroll-day" data-date={d.date} className={d.issue || d.sandwich === 'CANDIDATE' ? 'bg-amber-50/50' : ''}>
              <td className="px-3 py-2 whitespace-nowrap font-semibold text-slate-800">{fmtWeekday(d.date)}</td>
              <td className="px-3 py-2"><Pill tone={DAY_STATUS[d.status].tone}>{DAY_STATUS[d.status].label}</Pill></td>
              <td className="px-3 py-2 whitespace-nowrap tabular-nums">{clock(d.punchIn)}</td>
              <td className="px-3 py-2 whitespace-nowrap tabular-nums">{clock(d.punchOut)}</td>
              {money && <td className="px-3 py-2 text-right tabular-nums font-semibold text-slate-900">{pay(d.earned)}</td>}
              {money && <td className={`px-3 py-2 text-right tabular-nums ${Number(d.deduction) > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>{Number(d.deduction) > 0 ? `-${pay(d.deduction)}` : '–'}</td>}
              <td className="px-3 py-2 text-slate-600 min-w-[10rem]">{dayReason(d)}</td>
              {action && <td className="px-3 py-2 text-right">{action(d)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <ul className="md:hidden divide-y divide-slate-100">
      {days.map(d => (
        <li key={d.date} className={`px-3 py-2.5 text-xs ${d.issue || d.sandwich === 'CANDIDATE' ? 'bg-amber-50/50' : ''}`}>
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-semibold text-slate-900">{fmtWeekday(d.date)}</p><div className="mt-1"><Pill tone={DAY_STATUS[d.status].tone}>{DAY_STATUS[d.status].label}</Pill></div></div>
            {money && <div className="text-right tabular-nums"><p className="font-bold text-slate-900">{pay(d.earned)}</p>{Number(d.deduction) > 0 && <p className="text-rose-700">-{pay(d.deduction)}</p>}</div>}
          </div>
          {(d.punchIn || d.punchOut) && <p className="mt-1 text-slate-500 tabular-nums">{clock(d.punchIn)} – {clock(d.punchOut)}</p>}
          {dayReason(d) && <p className="mt-1 text-slate-600">{dayReason(d)}</p>}
          {action && <div className="mt-2">{action(d)}</div>}
        </li>
      ))}
    </ul>
  </>
);

export const Figure: React.FC<{ label: string; value: React.ReactNode; tone?: 'plain' | 'strong' | 'bad'; hint?: string; testId?: string }> = ({ label, value, tone = 'plain', hint, testId }) => (
  <div className={`rounded-xl border p-3 ${tone === 'strong' ? 'border-emerald-200 bg-emerald-50' : tone === 'bad' ? 'border-rose-200 bg-rose-50' : 'border-slate-200 bg-white'}`} data-testid={testId}>
    <p className="text-[11px] font-semibold text-slate-500">{label}</p>
    <p className={`mt-0.5 text-lg font-extrabold tabular-nums ${tone === 'strong' ? 'text-emerald-800' : tone === 'bad' ? 'text-rose-700' : 'text-slate-900'}`}>{value}</p>
    {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
  </div>
);

/** Month, department and search: the same three filters on every list. */
export const PayrollFilters: React.FC<{
  month?: string; onMonth?: (m: string) => void; departments: { id: string; name: string }[]; departmentId: string; onDepartment: (id: string) => void; search: string; onSearch: (s: string) => void; children?: React.ReactNode;
}> = ({ month, onMonth, departments, departmentId, onDepartment, search, onSearch, children }) => (
  <div className="flex flex-wrap items-center gap-2 p-3 border-b border-slate-100">
    {month && onMonth && <input type="month" aria-label="Payroll month" className={selectCls} value={month.slice(0, 7)} max={thisMonth().slice(0, 7)} onChange={e => e.target.value && onMonth(`${e.target.value}-01`)} />}
    <select aria-label="Department" className={selectCls} value={departmentId} onChange={e => onDepartment(e.target.value)}>
      <option value="">All departments</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
    <input type="search" aria-label="Search employees" placeholder="Search name or e-mail" className={`${selectCls} w-full sm:w-56`} value={search} onChange={e => onSearch(e.target.value)} />
    {children && <div className="flex flex-wrap gap-2 sm:ml-auto">{children}</div>}
  </div>
);

/** What is switched on. Shown on every payroll screen until both switches are on, so a preview is never taken for the real payroll. */
export const PayrollStateNotice: React.FC<{ s: PayrollSettings }> = ({ s }) => (s.enabled ? (
  s.sandwichEnabled ? null : <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">Sandwich leave is not switched on: possible cases are shown, nothing is deducted for them.</p>
) : (
  <p role="status" data-testid="payroll-off" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
    <b>Preview only.</b> Payroll is not switched on yet: salaries can be entered and every calculation checked, but no month can be finalised or paid and employees do not see these figures.
    {s.canChange ? ' Switch it on under Payroll rules once the policy is approved.' : ' The Managing Director switches it on once the policy is approved.'}
  </p>
));

export function saveBase64Pdf(r: { fileName: string; contentBase64: string }) {
  const bytes = Uint8Array.from(atob(r.contentBase64), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url; a.download = r.fileName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** Sends a long list in batches the database finishes well within its time limit; the results are added up. */
export async function inBatches<T>(ids: string[], size: number, send: (ids: string[]) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(await send(ids.slice(i, i + size)));
  return out;
}
