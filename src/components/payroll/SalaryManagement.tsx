import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Settings2 } from 'lucide-react';
import type { PayrollAdjustmentCategory, PayrollEmployeeMonth, PayrollHistoryMonth, PayrollPaymentMethod, PayrollReport, PayrollRow, PayrollSalaryList, PayrollSalaryRevision, PayrollSalaryRow, PayrollSettings } from '../../../shared/contracts';
import { PAYROLL_BATCH, payrollAdjustmentSchema, payrollSalarySchema, payrollSettingsSchema } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { payrollApi } from '../../lib/api/endpoints';
import { officeToday } from '../../lib/payouts';
import { csvBlob, writeWorkbook, type XCell } from '../../lib/xlsxWorkbook';
import { saveBlob } from '../../lib/xlsxWriter';
import { PageTitle } from '../layout/shell';
import { btn, Card, Dialog, ErrorBanner, Field, inputCls, Pill, Spinner, useDebounced } from '../team-member/pipeline/shared';
import { confirmAction, promptInput, toast } from '../feedback/AppFeedback';
import { Paged } from '../common/Paged';
import { BLOCKER, DayTable, dayCount, Employment, Figure, fmtDate, inBatches, monthName, pay, PayrollFilters, PayrollStateNotice, saveBase64Pdf, thisMonth } from './payrollShared';

/**
 * Salary Management: Accounts (employee salaries, the month's payroll) and the Super Admin (the same, with the company overview and the payroll rules).
 * The database decides who may open it and computes every figure; this screen only shows and sends.
 */
type Tab = 'overview' | 'salaries' | 'payroll';
export const SalaryManagement: React.FC<{ overview?: boolean }> = ({ overview = false }) => {
  const [tab, setTab] = useState<Tab>(overview ? 'overview' : 'salaries');
  const [rules, setRules] = useState(false);
  const [n, setN] = useState(0);
  const tabs: [Tab, string][] = [...(overview ? [['overview', 'Overview'] as [Tab, string]] : []), ['salaries', 'Employee salaries'], ['payroll', 'Monthly payroll']];
  return (
    <div className="space-y-5" data-testid="salary-management">
      <PageTitle title={overview ? 'Salary and payroll' : 'Salary Management'} subtitle="Monthly salary over all calendar days, Sundays included. Only half days, unpaid leave and verified sandwich days reduce it; late arrivals never do."
        actions={overview ? <button type="button" className={btn.secondary} onClick={() => setRules(true)}><Settings2 className="w-3.5 h-3.5" aria-hidden /> Payroll rules</button> : undefined} />
      <div role="tablist" aria-label="Salary sections" className="flex gap-1.5 overflow-x-auto pb-1">
        {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-9 shrink-0 rounded-xl border px-3.5 text-sm font-semibold ${tab === id ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>{label}</button>)}
      </div>
      {tab === 'salaries' ? <Salaries key={n} /> : <Payroll key={`${tab}${n}`} overview={tab === 'overview'} />}
      {rules && <RulesDialog onClose={() => setRules(false)} onSaved={() => { setRules(false); setN(x => x + 1); toast.success('The payroll rules were saved.'); }} />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Employee salaries
// ---------------------------------------------------------------------------
const th = 'px-3 py-2 font-semibold whitespace-nowrap';
const thTight = 'px-2 py-2 font-semibold whitespace-nowrap';   // the month's table has twelve columns
const Salaries: React.FC = () => {
  const [dept, setDept] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [unset, setUnset] = useState(false);
  const [data, setData] = useState<PayrollSalaryList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<PayrollSalaryRow | null>(null);
  const [report, setReport] = useState<PayrollSalaryRow | null>(null);
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current; setError(null);
    payrollApi.salaries({ search: q || undefined, departmentId: dept || undefined }).then(d => { if (mine === seq.current) setData(d); }, e => { if (mine === seq.current) setError(errorMessage(e)); });
  }, [q, dept]);
  useEffect(load, [load]);
  const items = data?.items ?? [];
  const missing = items.filter(i => i.monthlySalary === null);
  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} onRetry={load} />}
      {data && <PayrollStateNotice s={data.settings} />}
      <Card className="overflow-hidden">
        <PayrollFilters departments={data?.departments ?? []} departmentId={dept} onDepartment={setDept} search={search} onSearch={setSearch}>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={unset} onChange={e => setUnset(e.target.checked)} /> Salary not set ({missing.length})</label>
        </PayrollFilters>
        {!data ? (error ? null : <Spinner />) : (unset ? missing : items).length === 0 ? <p className="p-8 text-center text-xs text-slate-500">Nobody matches.</p> : (
          <Paged items={unset ? missing : items} pageSize={25} noun="employees">{rows => (
            <div className="overflow-x-auto"><table className="w-full text-xs" data-testid="salary-table">
              <thead className="bg-slate-50 text-slate-500 text-left"><tr><th className={th}>Employee</th><th className={th}>Department</th><th className={th}>Joined</th><th className={th}>Status</th><th className={`${th} text-right`}>Monthly salary</th>
                <th className={`${th} text-right`}>Per day ({data.calendarDays} days)</th><th className={`${th} text-right`}>Half day</th><th className={th}>Effective from</th><th className={th} /></tr></thead>
              <tbody className="divide-y divide-slate-100">{rows.map(r => (
                <tr key={r.profileId} data-testid="salary-row">
                  <td className="px-3 py-2.5 min-w-[10rem]"><p className="font-semibold text-slate-900">{r.name}</p><p className="text-slate-500">{r.employeeCode}</p></td>
                  <td className="px-3 py-2.5"><p>{r.department ?? '–'}</p><p className="text-slate-500">{r.designation}</p></td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(r.joiningDate)}</td>
                  <td className="px-3 py-2.5"><Employment p={r} />{r.employment.confirmedFrom && <p className="mt-0.5 text-slate-500 whitespace-nowrap">from {fmtDate(r.employment.confirmedFrom)}</p>}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-bold text-slate-900">{r.monthlySalary === null ? <><Pill tone="red">Not set</Pill>{r.hrRecordText && <p className="mt-0.5 font-normal text-slate-500">HR record: {r.hrRecordText}</p>}</> : pay(r.monthlySalary)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{pay(r.perDay)}</td><td className="px-3 py-2.5 text-right tabular-nums">{pay(r.halfDay)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(r.effectiveFrom)}{r.next && <p className="text-indigo-700">{pay(r.next.monthlySalary)} from {fmtDate(r.next.effectiveFrom)}</p>}</td>
                  <td className="px-3 py-2.5"><div className="flex justify-end gap-2">
                    <button type="button" className={btn.secondary} onClick={() => setEdit(r)}>{r.self ? 'History' : r.monthlySalary === null ? 'Set salary' : 'Edit salary'}</button>
                    <button type="button" className={btn.secondary} onClick={() => setReport(r)}>Salary report</button></div></td>
                </tr>))}</tbody>
            </table></div>
          )}</Paged>
        )}
      </Card>
      {edit && <SalaryDialog row={edit} onClose={() => setEdit(null)} onSaved={() => { toast.success('The salary was saved.'); load(); }} />}
      {report && <EmployeeMonth id={report.profileId} month={thisMonth()} onClose={() => setReport(null)} />}
    </div>
  );
};

const SalaryDialog: React.FC<{ row: PayrollSalaryRow; onClose: () => void; onSaved: () => void }> = ({ row, onClose, onSaved }) => {
  const [history, setHistory] = useState<PayrollSalaryRevision[] | null>(null);
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState(row.monthlySalary === null && row.joiningDate ? row.joiningDate : thisMonth());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(crypto.randomUUID());   // the same form sent twice is one salary
  useEffect(() => { payrollApi.salaryHistory(row.profileId).then(setHistory, e => setError(errorMessage(e))); }, [row.profileId]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = payrollSalarySchema.safeParse({ monthlySalary: amount, effectiveFrom: from, reason: reason || undefined, requestId: request.current });
    if (!p.success) { setError(p.error.issues[0]?.message ?? 'Check the values.'); return; }
    setBusy(true); setError(null);
    try { setHistory(await payrollApi.setSalary(row.profileId, p.data)); request.current = crypto.randomUUID(); setAmount(''); setReason(''); onSaved(); } catch (x) { setError(errorMessage(x)); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Salary: ${row.name}`} description="A new salary starts on its date; earlier months keep the salary they had." onClose={onClose} size="xl">
      {error && <ErrorBanner message={error} />}
      {row.self ? <p className="text-xs text-slate-600">Another Accounts member or the Managing Director sets your own salary.</p> : (
        <form onSubmit={save} className="grid sm:grid-cols-2 gap-3" noValidate>
          <Field label="Monthly salary (₹)" required htmlFor="sm-amount"><input id="sm-amount" inputMode="decimal" className={inputCls} value={amount} onChange={e => setAmount(e.target.value)} placeholder={row.monthlySalary ? String(row.monthlySalary) : 'e.g. 10000'} /></Field>
          <Field label="Effective from" required htmlFor="sm-from"><input id="sm-from" type="date" className={inputCls} value={from} onChange={e => setFrom(e.target.value)} /></Field>
          <div className="sm:col-span-2"><Field label="Reason" htmlFor="sm-reason"><input id="sm-reason" className={inputCls} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} placeholder="Joining salary, increment, correction…" /></Field></div>
          <div className="sm:col-span-2 flex justify-end"><button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save salary'}</button></div>
        </form>
      )}
      <h3 className="text-xs font-bold text-slate-900">Revision and increment history</h3>
      {!history ? <Spinner /> : history.length === 0 ? <p className="text-xs text-slate-500">No salary entered yet.</p> : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-xs">{history.map(h => (
          <li key={h.id} className={`flex justify-between gap-3 px-3 py-2 ${h.replaced ? 'text-slate-400 line-through' : ''}`}>
            <span>From {fmtDate(h.effectiveFrom)}{h.reason ? ` · ${h.reason}` : ''}<span className="block text-[11px] text-slate-500">{h.by ?? 'Deleted account'}, {fmtDate(h.at)}{h.replaced ? ' · replaced' : ''}</span></span>
            <span className="text-right tabular-nums font-bold">{pay(h.monthlySalary)}{h.change ? <span className={`block text-[11px] font-semibold ${h.change > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{h.change > 0 ? '+' : ''}{pay(h.change)}</span> : null}</span>
          </li>))}</ul>
      )}
    </Dialog>
  );
};

// ---------------------------------------------------------------------------
// The month
// ---------------------------------------------------------------------------
const rowStatus = (r: PayrollRow) => (r.payment ? 'PAID' : r.finalised ? 'UNPAID' : r.blockers.length === 0 ? 'READY' : 'PENDING');
const STATUS = { PAID: { label: 'Paid', tone: 'green' }, UNPAID: { label: 'Finalised, not paid', tone: 'indigo' }, READY: { label: 'Ready to finalise', tone: 'green' }, PENDING: { label: 'Waiting', tone: 'orange' } } as const;
const total = (rows: PayrollRow[], f: (r: PayrollRow) => number) => rows.reduce((a, r) => a + Number(f(r)), 0);

const COLUMNS: [string, (r: PayrollRow) => XCell][] = [
  ['Employee ID', r => r.employeeCode], ['Employee', r => r.name], ['Department', r => r.department], ['Designation', r => r.designation], ['Monthly salary', r => r.monthlySalary], ['Calendar days', r => r.calendarDays],
  ['Per-day salary', r => r.perDay], ['Full working days', r => r.fullDays], ['Half days', r => r.halfDays], ['Late arrivals', r => r.lateArrivals], ['Paid Sundays / weekly offs', r => r.paidWeeklyOffs], ['Paid holidays', r => r.paidHolidays],
  ['Paid leaves', r => Number(r.paidLeaveDays) + r.statutoryLeaveDays], ['Unpaid leaves', r => Number(r.unpaidDays)], ['Sandwich days', r => r.sandwichDays], ['Attendance deductions', r => r.deductions.total],
  ['Attendance-adjusted salary', r => r.attendanceSalary], ['Other adjustments', r => r.adjustments], ['Payable salary', r => r.payable], ['Payroll status', r => (r.finalised ? 'Finalised' : 'Not finalised')],
  ['Payment status', r => (r.payment ? `Paid ${r.payment.paidOn}` : 'Not paid')]
];

const Payroll: React.FC<{ overview: boolean }> = ({ overview }) => {
  const [month, setMonth] = useState(thisMonth());
  const [dept, setDept] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [data, setData] = useState<PayrollReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current; setError(null);
    payrollApi.report({ month, departmentId: dept || undefined, search: q || undefined }).then(d => { if (mine === seq.current) setData(d); }, e => { if (mine === seq.current) setError(errorMessage(e)); });
  }, [month, dept, q]);
  useEffect(load, [load]);
  const items = data?.items ?? [];
  const ready = items.filter(r => rowStatus(r) === 'READY');
  const exportAs = async (format: 'XLSX' | 'CSV') => {
    setBusy(format);
    try {
      const r = await payrollApi.report({ month, departmentId: dept || undefined, search: q || undefined, export: format });   // read again, and recorded in the audit log
      const rows: XCell[][] = [COLUMNS.map(c => c[0]), ...r.items.map(i => COLUMNS.map(c => c[1](i) ?? ''))];
      const name = `Payroll-${month.slice(0, 7)}${dept ? `-${(r.departments.find(d => d.id === dept)?.name ?? 'department').replace(/[^A-Za-z0-9]+/g, '-')}` : ''}`;
      saveBlob(format === 'CSV' ? csvBlob(rows as (string | number)[][]) : await writeWorkbook([{ name: monthName(month), rows, table: true, widths: COLUMNS.map((_, i) => (i === 1 || i === 2 || i === 3 ? 24 : 16)) }]), `${name}.${format.toLowerCase()}`);
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  const finalise = async () => {
    if (!(await confirmAction({ title: `Finalise ${ready.length} salar${ready.length === 1 ? 'y' : 'ies'} for ${monthName(month)}?`, description: `${pay(total(ready, r => r.payable))} in total. Finalised figures are locked: later changes need an approved adjustment.`, confirmLabel: 'Finalise payroll' }))) return;
    setBusy('FINALISE');
    try {
      const r = await inBatches(ready.map(x => x.profileId), PAYROLL_BATCH, ids => payrollApi.finalise(month, ids));
      const left = r.flatMap(x => x.skipped);
      toast.success(`${r.reduce((a, x) => a + (x.finalised ?? 0), 0)} finalised${left.length ? `; ${left.length} changed meanwhile and wait` : ''}.`);
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); load(); }
  };
  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} onRetry={load} />}
      {data && <PayrollStateNotice s={data.settings} />}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="payroll-cards">
          <Figure label="Total payroll" value={pay(total(items, r => r.payable))} tone="strong" hint={`${items.length} employees`} />
          <Figure label="Attendance deductions" value={pay(total(items, r => r.deductions.total))} hint={`of which sandwich leave ${pay(total(items, r => r.deductions.sandwich))}`} />
          <Figure label="Finalised" value={`${items.filter(r => r.finalised).length} of ${items.length}`} hint={`${items.filter(r => r.payment).length} paid`} />
          <Figure label="Waiting" value={items.filter(r => rowStatus(r) === 'PENDING').length} hint={`${items.filter(r => r.blockers.includes('ATTENDANCE_PENDING')).length} for attendance, ${items.filter(r => r.monthlySalary === null).length} without a salary`} />
          {overview && <Figure label="Confirmed employees" value={items.filter(r => r.employment.status === 'FULL_TIME').length} />}
          {overview && <Figure label="Probation or confirmation pending" value={items.filter(r => ['PROBATION', 'CONFIRMATION_PENDING'].includes(r.employment.status)).length} />}
          {overview && <Figure label="Paid" value={pay(total(items.filter(r => r.payment), r => r.payment!.amount))} />}
          {overview && <Figure label="Finalised, not paid" value={pay(total(items.filter(r => rowStatus(r) === 'UNPAID'), r => r.payable))} />}
        </div>
      )}
      {overview && data && <Departments rows={items} />}
      <Card className="overflow-hidden">
        <PayrollFilters month={month} onMonth={setMonth} departments={data?.departments ?? []} departmentId={dept} onDepartment={setDept} search={search} onSearch={setSearch}>
          <button type="button" className={btn.secondary} disabled={!!busy || !items.length} onClick={() => void exportAs('XLSX')}><Download className="w-3.5 h-3.5" aria-hidden /> {busy === 'XLSX' ? 'Preparing…' : dept ? 'Export department (Excel)' : 'Export payroll (Excel)'}</button>
          <button type="button" className={btn.secondary} disabled={!!busy || !items.length} onClick={() => void exportAs('CSV')}>CSV</button>
          <button type="button" className={btn.primary} disabled={!!busy || !ready.length || !data?.settings.enabled} onClick={() => void finalise()}>{busy === 'FINALISE' ? 'Finalising…' : `Finalise payroll (${ready.length})`}</button>
        </PayrollFilters>
        {!data ? (error ? null : <Spinner />) : items.length === 0 ? <p className="p-8 text-center text-xs text-slate-500">Nobody matches.</p> : (
          <Paged items={items} pageSize={25} noun="employees">{rows => (
            <div className="overflow-x-auto"><table className="w-full text-xs" data-testid="payroll-table">
              <thead className="bg-slate-50 text-slate-500 text-left"><tr><th className={thTight}>Employee</th><th className={`${thTight} text-right`}>Monthly</th><th className={thTight}>Full / half</th><th className={thTight}>Late</th><th className={thTight}>Paid leave</th><th className={thTight}>Unpaid</th><th className={thTight}>Sandwich</th>
                <th className={`${thTight} text-right`}>Deductions</th><th className={`${thTight} text-right`}>Adjustments</th><th className={`${thTight} text-right`}>Payable</th><th className={thTight}>Status</th><th className={thTight} /></tr></thead>
              <tbody className="divide-y divide-slate-100">{rows.map(r => { const s = rowStatus(r); return (
                <tr key={r.profileId} data-testid="payroll-row">
                  <td className="px-2 py-2.5 min-w-[10rem]"><p className="font-semibold text-slate-900">{r.name}</p><p className="text-slate-500">{r.employeeCode} · {r.department ?? '–'}</p></td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{pay(r.monthlySalary)}</td><td className="px-2 py-2.5 tabular-nums">{r.fullDays} / {r.halfDays}</td><td className="px-2 py-2.5 tabular-nums">{r.lateArrivals}</td>
                  <td className="px-2 py-2.5 tabular-nums">{dayCount(Number(r.paidLeaveDays) + r.statutoryLeaveDays)}</td><td className="px-2 py-2.5 tabular-nums">{dayCount(r.unpaidDays)}</td><td className="px-2 py-2.5 tabular-nums">{r.sandwichDays}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-rose-700">{r.deductions.total > 0 ? `-${pay(r.deductions.total)}` : '–'}</td><td className="px-2 py-2.5 text-right tabular-nums">{r.adjustments ? pay(r.adjustments) : '–'}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums font-bold text-slate-900">{pay(r.payable)}</td>
                  <td className="px-2 py-2.5"><Pill tone={STATUS[s].tone}>{STATUS[s].label}</Pill>{s === 'PENDING' && <p className="mt-0.5 text-slate-500">{r.blockers.map(b => BLOCKER[b]).join(', ')}</p>}{r.changedAfterFinal !== null && <p className="mt-0.5 text-orange-700">Attendance changed since</p>}</td>
                  <td className="px-2 py-2.5 text-right"><button type="button" className={btn.secondary} onClick={() => setOpen(r.profileId)}>Breakdown</button></td>
                </tr>); })}</tbody>
            </table></div>
          )}</Paged>
        )}
      </Card>
      {overview && <History />}
      {open && <EmployeeMonth id={open} month={month} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
};

const Departments: React.FC<{ rows: PayrollRow[] }> = ({ rows }) => {
  const by = new Map<string, PayrollRow[]>();
  for (const r of rows) by.set(r.department ?? 'No department', [...(by.get(r.department ?? 'No department') ?? []), r]);
  const list = [...by].map(([name, r]) => ({ name, n: r.length, payable: total(r, x => x.payable), ded: total(r, x => x.deductions.total) })).sort((a, b) => b.payable - a.payable);
  const max = Math.max(1, ...list.map(d => d.payable));
  return (
    <Card className="p-4">
      <h3 className="text-sm font-bold text-slate-900">Salary by department</h3>
      <ul className="mt-3 space-y-2.5 text-xs">{list.map(d => (
        <li key={d.name}><div className="flex justify-between gap-3"><span className="font-semibold text-slate-800">{d.name} <span className="font-normal text-slate-500">({d.n})</span></span><span className="tabular-nums"><b>{pay(d.payable)}</b>{d.ded > 0 && <span className="text-slate-500"> after {pay(d.ded)} deductions</span>}</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-slate-100" aria-hidden><div className="h-full rounded-full bg-blue-500" style={{ width: `${(d.payable / max) * 100}%` }} /></div></li>))}</ul>
    </Card>
  );
};
const History: React.FC = () => {
  const [rows, setRows] = useState<PayrollHistoryMonth[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { payrollApi.history().then(setRows, e => setError(errorMessage(e))); }, []);
  return (
    <Card className="overflow-hidden"><h3 className="p-4 text-sm font-bold text-slate-900 border-b border-slate-100">Previous monthly payroll</h3>
      {error ? <div className="p-4"><ErrorBanner message={error} /></div> : !rows ? <Spinner /> : rows.length === 0 ? <p className="p-4 text-xs text-slate-500">No month has been finalised yet.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="bg-slate-50 text-slate-500 text-left"><tr><th className={th}>Month</th><th className={th}>Employees</th><th className={`${th} text-right`}>Deductions</th><th className={`${th} text-right`}>Payable</th><th className={`${th} text-right`}>Paid</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map(r => <tr key={r.month}><td className="px-3 py-2.5 font-semibold">{monthName(r.month)}</td><td className="px-3 py-2.5">{r.employees}</td><td className="px-3 py-2.5 text-right tabular-nums">{pay(r.deductions)}</td><td className="px-3 py-2.5 text-right tabular-nums font-bold">{pay(r.payable)}</td><td className="px-3 py-2.5 text-right tabular-nums">{pay(r.paid)}</td></tr>)}</tbody></table></div>)}
    </Card>
  );
};

// ---------------------------------------------------------------------------
// One person's month: breakdown, days, adjustments, payment
// ---------------------------------------------------------------------------
const CATEGORY: Record<PayrollAdjustmentCategory, string> = { STATUTORY: 'Statutory (PF, ESI, PT, TDS)', ALLOWANCE: 'Allowance', RECOVERY: 'Recovery', CORRECTION: 'Correction', OTHER: 'Other' };
const METHOD: Record<PayrollPaymentMethod, string> = { BANK_TRANSFER: 'Bank transfer', UPI: 'UPI', CHEQUE: 'Cheque', CASH: 'Cash', OTHER: 'Other' };
const EmployeeMonth: React.FC<{ id: string; month: string; onClose: () => void }> = ({ id, month: first, onClose }) => {
  const [month, setMonth] = useState(first);
  const [d, setD] = useState<PayrollEmployeeMonth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<'adjust' | 'pay' | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; setD(null); setError(null); setForm(null); payrollApi.employee(id, month).then(x => { if (live) setD(x); }, e => { if (live) setError(errorMessage(e)); }); return () => { live = false; }; }, [id, month]);
  const run = async (send: () => Promise<PayrollEmployeeMonth>, done: string) => {
    setBusy(true); setError(null);
    try { setD(await send()); setForm(null); toast.success(done); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const reject = async (aid: string) => { const note = await promptInput({ title: 'Reject this adjustment?', label: 'Reason', confirmLabel: 'Reject' }); if (note) void run(() => payrollApi.decideAdjustment(aid, false, note), 'The adjustment was rejected.'); };
  const voidPay = async () => { const note = await promptInput({ title: 'Remove the recorded payment?', label: 'Reason', confirmLabel: 'Remove' }); if (note && d?.payrollId) void run(() => payrollApi.voidPayment(d.payrollId!, note), 'The payment record was removed.'); };
  const pdf = async () => { setBusy(true); try { saveBase64Pdf(await payrollApi.statement(id, month)); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } };
  return (
    <Dialog title={d ? `Salary breakdown: ${d.name}` : 'Salary breakdown'} description={d ? `${d.employeeCode} · ${d.department ?? ''} · ${d.designation}` : undefined} onClose={onClose} wide>
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" aria-label="Month" className={`${inputCls} !w-44`} value={month.slice(0, 7)} max={thisMonth().slice(0, 7)} onChange={e => e.target.value && setMonth(`${e.target.value}-01`)} />
        {d && <Pill tone={STATUS[rowStatus(d)].tone}>{STATUS[rowStatus(d)].label}</Pill>}
        {d && <div className="flex flex-wrap gap-2 sm:ml-auto">
          <button type="button" className={btn.secondary} disabled={busy} onClick={() => void pdf()}><Download className="w-3.5 h-3.5" aria-hidden /> Salary statement</button>
          {!d.payment && <button type="button" className={btn.secondary} disabled={busy} onClick={() => setForm(form === 'adjust' ? null : 'adjust')}>Add adjustment</button>}
          {d.finalised && !d.payment && <button type="button" className={btn.primary} disabled={busy} onClick={() => setForm(form === 'pay' ? null : 'pay')}>Record payment</button>}
          {d.payment && <button type="button" className={btn.danger} disabled={busy} onClick={() => void voidPay()}>Remove payment record</button>}
        </div>}
      </div>
      {error && <ErrorBanner message={error} />}
      {!d ? !error && <Spinner /> : (
        <div className="space-y-4">
          {!d.finalised && d.blockers.length > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Before this month can be finalised: {d.blockers.map(b => BLOCKER[b].toLowerCase()).join(', ')}.</p>}
          {d.changedAfterFinal !== null && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Attendance or leave changed after this month was finalised: it would now be {pay(d.changedAfterFinal)} {d.changedAfterFinal > 0 ? 'more' : 'less'}. Record an adjustment if it should be settled.</p>}
          {form === 'adjust' && <AdjustForm busy={busy} onCancel={() => setForm(null)} onSave={b => run(() => payrollApi.addAdjustment(id, { ...b, month }), 'Saved. A second Accounts person approves it.')} onError={setError} />}
          {form === 'pay' && <PayForm amount={d.payable} busy={busy} onCancel={() => setForm(null)} onSave={b => run(() => payrollApi.recordPayment(d.payrollId!, { ...b, expectedAmount: d.payable }), 'The payment was recorded.')} />}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Figure label="Monthly salary" value={pay(d.monthlySalary)} hint={d.salaryRevised ? 'Revised during the month' : undefined} /><Figure label={`Per day (${d.calendarDays} days)`} value={pay(d.perDay)} /><Figure label="Half day" value={pay(d.halfDay)} /><Figure label="Payable" value={pay(d.payable)} tone="strong" />
          </div>
          <dl className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
            {([[`Salary of ${d.employedDays} days employed`, d.eligibleSalary], [`Half days (${d.halfDays})`, -d.deductions.halfDay], [`Unpaid leave and absence (${dayCount(d.unpaidDays)})`, -d.deductions.unpaid], [`Sandwich leave (${d.sandwichDays})`, -d.deductions.sandwich], [`Late arrivals (${d.lateArrivals})`, 0]] as [string, number][])
              .map(([k, v]) => <div key={k} className="flex justify-between gap-3 px-3 py-2"><dt className="text-slate-600">{k}</dt><dd className="tabular-nums font-semibold">{pay(v || 0)}</dd></div>)}
            <div className="flex justify-between gap-3 px-3 py-2 bg-slate-50 font-bold"><dt>Attendance-adjusted salary</dt><dd className="tabular-nums">{pay(d.attendanceSalary)}</dd></div>
            {d.adjustmentItems.map(a => (
              <div key={a.id} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${a.status === 'REJECTED' ? 'text-slate-400 line-through' : ''}`}>
                <dt className="text-slate-600">{CATEGORY[a.category]}: {a.description}<span className="block text-[11px] text-slate-500">{a.by ?? 'Deleted account'}{a.decidedBy ? ` · ${a.status === 'APPROVED' ? 'approved' : 'rejected'} by ${a.decidedBy}` : ''}{a.note ? ` · ${a.note}` : ''}</span></dt>
                <dd className="flex items-center gap-2 tabular-nums font-semibold">{pay(a.amount)}{a.status === 'PENDING' && (a.canDecide ? <><button type="button" className={btn.green} disabled={busy} onClick={() => void run(() => payrollApi.decideAdjustment(a.id, true), 'The adjustment was approved.')}>Approve</button><button type="button" className={btn.danger} disabled={busy} onClick={() => void reject(a.id)}>Reject</button></> : <Pill tone="orange">Waiting for a second person</Pill>)}</dd>
              </div>))}
            <div className="flex justify-between gap-3 px-3 py-2 bg-emerald-50 font-bold text-emerald-900"><dt>Payable salary</dt><dd className="tabular-nums">{pay(d.payable)}</dd></div>
            {d.payment && <div className="flex justify-between gap-3 px-3 py-2"><dt className="text-slate-600">Paid {fmtDate(d.payment.paidOn)} by {METHOD[d.payment.method].toLowerCase()}{d.payment.reference ? `, ref ${d.payment.reference}` : ''}</dt><dd className="tabular-nums font-semibold">{pay(d.payment.amount)}</dd></div>}
          </dl>
          <div className="rounded-xl border border-slate-200 overflow-hidden"><DayTable days={d.days} money /></div>
        </div>
      )}
    </Dialog>
  );
};

const AdjustForm: React.FC<{ busy: boolean; onCancel: () => void; onError: (m: string) => void; onSave: (b: { category: PayrollAdjustmentCategory; amount: number; description: string; requestId: string }) => void }> = ({ busy, onCancel, onSave, onError }) => {
  const [category, setCategory] = useState<PayrollAdjustmentCategory>('STATUTORY');
  const [sign, setSign] = useState<'-' | '+'>('-');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const request = useRef(crypto.randomUUID());
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Math.abs(Number(amount));
    const p = payrollAdjustmentSchema.safeParse({ month: thisMonth(), category, amount: sign === '-' ? -n : n, description, requestId: request.current });
    if (!p.success) { onError(p.error.issues[0]?.message ?? 'Check the values.'); return; }
    onSave({ category, amount: p.data.amount, description: p.data.description, requestId: request.current });
  };
  return (
    <form onSubmit={save} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 grid sm:grid-cols-3 gap-3" noValidate>
      <Field label="Kind" htmlFor="pa-kind"><select id="pa-kind" className={inputCls} value={category} onChange={e => setCategory(e.target.value as PayrollAdjustmentCategory)}>{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Effect" htmlFor="pa-sign"><select id="pa-sign" className={inputCls} value={sign} onChange={e => setSign(e.target.value as '-' | '+')}><option value="-">Deduct from the salary</option><option value="+">Add to the salary</option></select></Field>
      <Field label="Amount (₹)" required htmlFor="pa-amount"><input id="pa-amount" inputMode="decimal" className={inputCls} value={amount} onChange={e => setAmount(e.target.value)} /></Field>
      <div className="sm:col-span-3"><Field label="What it is for (the employee sees it once approved)" required htmlFor="pa-desc"><input id="pa-desc" className={inputCls} value={description} maxLength={300} onChange={e => setDescription(e.target.value)} /></Field></div>
      <div className="sm:col-span-3 flex justify-end gap-2"><button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Cancel</button><button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Send for approval'}</button></div>
    </form>
  );
};
const PayForm: React.FC<{ amount: number; busy: boolean; onCancel: () => void; onSave: (b: { paidOn: string; method: PayrollPaymentMethod; reference?: string }) => void }> = ({ amount, busy, onCancel, onSave }) => {
  const [paidOn, setPaidOn] = useState(officeToday());
  const [method, setMethod] = useState<PayrollPaymentMethod>('BANK_TRANSFER');
  const [reference, setReference] = useState('');
  return (
    <form onSubmit={e => { e.preventDefault(); onSave({ paidOn, method, reference: reference || undefined }); }} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 grid sm:grid-cols-3 gap-3" noValidate>
      <p className="sm:col-span-3 text-xs text-slate-700">Records that <b>{pay(amount)}</b> was paid outside the CRM. No money is transferred from here.</p>
      <Field label="Paid on" required htmlFor="pp-on"><input id="pp-on" type="date" className={inputCls} value={paidOn} max={officeToday()} onChange={e => setPaidOn(e.target.value)} /></Field>
      <Field label="Method" htmlFor="pp-how"><select id="pp-how" className={inputCls} value={method} onChange={e => setMethod(e.target.value as PayrollPaymentMethod)}>{Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Reference (UTR)" htmlFor="pp-ref"><input id="pp-ref" className={inputCls} value={reference} maxLength={120} onChange={e => setReference(e.target.value)} /></Field>
      <div className="sm:col-span-3 flex justify-end gap-2"><button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Cancel</button><button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</button></div>
    </form>
  );
};

// ---------------------------------------------------------------------------
// The Super Admin's switches
// ---------------------------------------------------------------------------
const RulesDialog: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const [s, setS] = useState<PayrollSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { payrollApi.settings().then(x => setS({ ...x, approvalNote: x.approvalNote ?? '' }), e => setError(errorMessage(e))); }, []);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    const p = payrollSettingsSchema.safeParse({ enabled: s.enabled, startMonth: s.startMonth, sandwichEnabled: s.sandwichEnabled, fullDayOut: s.fullDayOut, morningHalfOut: s.morningHalfOut, approvalNote: s.approvalNote || null });
    if (!p.success) { setError(p.error.issues[0]?.message ?? 'Check the values.'); return; }
    setBusy(true); setError(null);
    try { await payrollApi.saveSettings({ ...p.data, startMonth: p.data.startMonth ?? null }); onSaved(); } catch (x) { setError(errorMessage(x)); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Payroll rules" description="Each change is recorded in the audit log." onClose={onClose} size="lg">
      {error && <ErrorBanner message={error} />}
      {!s ? !error && <Spinner /> : (
        <form onSubmit={save} className="space-y-3 text-xs" noValidate>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={s.enabled} onChange={e => setS({ ...s, enabled: e.target.checked })} /><span><b>Payroll is switched on.</b> Accounts can finalise months, and employees see their salary in the Wallet.</span></label>
          <Field label="First payroll month" htmlFor="pr-start"><input id="pr-start" type="month" className={inputCls} value={s.startMonth?.slice(0, 7) ?? ''} onChange={e => setS({ ...s, startMonth: e.target.value ? `${e.target.value}-01` : null })} /></Field>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={s.sandwichEnabled} onChange={e => setS({ ...s, sandwichEnabled: e.target.checked })} /><span><b>Sandwich leave is switched on.</b> A weekly off or holiday between two unpaid days can be deducted, after HR approves the case. Confirm first that the law on paid weekly offs allows it for your employees.</span></label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Full day: punch-out from" htmlFor="pr-full"><input id="pr-full" type="time" className={inputCls} value={s.fullDayOut} onChange={e => setS({ ...s, fullDayOut: e.target.value })} /></Field>
            <Field label="Morning half: punch-out until" htmlFor="pr-half"><input id="pr-half" type="time" className={inputCls} value={s.morningHalfOut} onChange={e => setS({ ...s, morningHalfOut: e.target.value })} /></Field>
          </div>
          <p className="text-slate-500">A punch-out between these two times goes to HR: nothing is deducted for it automatically.</p>
          <Field label="Who approved the policy and its legal check" htmlFor="pr-note"><textarea id="pr-note" rows={3} className={inputCls} value={s.approvalNote ?? ''} maxLength={1000} onChange={e => setS({ ...s, approvalNote: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className={btn.secondary} onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save rules'}</button></div>
        </form>
      )}
    </Dialog>
  );
};

export default SalaryManagement;
