import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { DivisionSummaryRow } from '../../../../shared/contracts';
import { financeApi } from '../../../lib/api/endpoints';
import { userMessage } from '../../../lib/feedback/errors';
import { Empty, ErrorBanner, inputClass, Loading } from '../../support-member/SupportParts';
import { money, useFinanceRefresh } from './FinanceBits';
import { useRevenueDepartments } from './AccountsIncome';

const SIDE: Record<DivisionSummaryRow['division'], string> = { SALES: 'Sales', SUPPORT: 'Support', UNCLASSIFIED: 'Not classified' };
const net = (n: number) => (n < 0 ? 'text-rose-700' : 'text-slate-900');
const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

/**
 * Department Income: every revenue department split into Sales and Support, from the figures the department cards use (one database
 * function, so Sales + Support + not classified is the card's total, nothing counted twice). Each row names its two categories exactly
 * ("Whatsbox Sales Income", "Whatsbox Sales Expense"). A record with no division is shown as Not classified for Accounts to classify; it is
 * never guessed. The CSV holds the rows as filtered.
 */
export const DivisionSummaryTable: React.FC = () => {
  const departments = useRevenueDepartments();
  const [department, setDepartment] = useState('');
  const [division, setDivision] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rows, setRows] = useState<DivisionSummaryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rangeBad = !!from && !!to && from > to;

  const load = useCallback(() => {
    if (rangeBad) return;
    financeApi.divisionSummary({ departmentId: department || undefined, division: division || undefined, from: from || undefined, to: to || undefined }).then(
      r => { setRows(r.rows); setError(null); },
      e => setError(userMessage(e))
    );
  }, [department, division, from, to, rangeBad]);
  useEffect(load, [load]);
  useFinanceRefresh(load);

  const groups = useMemo(() => {
    const m = new Map<string, { name: string; rows: DivisionSummaryRow[] }>();
    for (const r of rows ?? []) (m.get(r.departmentId) ?? m.set(r.departmentId, { name: r.department, rows: [] }).get(r.departmentId)!).rows.push(r);
    return [...m.values()];
  }, [rows]);
  const unclassified = (rows ?? []).filter(r => r.division === 'UNCLASSIFIED');

  const exportCsv = () => {
    const head = ['Department', 'Division', 'Income category', 'Income', 'Expense category', 'Expense', 'Net'];
    const lines = (rows ?? []).map(r => [r.department, SIDE[r.division], `${r.department} ${SIDE[r.division]} Income`, r.income, `${r.department} ${SIDE[r.division]} Expense`, r.expense, r.net]);
    const blob = new Blob([[head, ...lines].map(l => l.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `department-division-summary${from || to ? `-${from || 'start'}-to-${to || 'today'}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="space-y-3" aria-label="Income and expenses by department and division" data-testid="division-summary">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Income and expenses by department and division</h2>
          <p className="text-xs text-slate-500">Each department's Sales and Support side. A department's total is Sales + Support (+ records not yet classified).</p>
        </div>
        <button type="button" onClick={exportCsv} disabled={!rows?.length}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50" data-testid="division-export">
          <Download className="w-3.5 h-3.5" aria-hidden="true" /> Export CSV
        </button>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <label className="text-[11px] font-semibold text-slate-600">Department
          <select className={`${inputClass} mt-1`} value={department} onChange={e => setDepartment(e.target.value)} data-testid="division-department">
            <option value="">All departments</option>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-600">Division
          <select className={`${inputClass} mt-1`} value={division} onChange={e => setDivision(e.target.value)} data-testid="division-division">
            <option value="">Sales and Support</option>
            <option value="SALES">Sales</option>
            <option value="SUPPORT">Support</option>
            <option value="UNCLASSIFIED">Not classified</option>
          </select>
        </label>
        <label className="text-[11px] font-semibold text-slate-600">From
          <input type="date" className={`${inputClass} mt-1`} value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} data-testid="division-from" />
        </label>
        <label className="text-[11px] font-semibold text-slate-600">To
          <input type="date" className={`${inputClass} mt-1`} value={to} min={from || undefined} onChange={e => setTo(e.target.value)} data-testid="division-to" />
        </label>
      </div>
      {rangeBad && <p role="alert" className="text-xs text-rose-700">The start date is after the end date.</p>}
      {error && <ErrorBanner message={error} onRetry={load} />}
      {unclassified.length > 0 && (
        <p role="status" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2" data-testid="division-unclassified">
          {unclassified.length} department{unclassified.length === 1 ? ' has' : 's have'} records with no Sales / Support division ({unclassified.map(u => u.department).join(', ')}). They are shown as Not classified and counted in the department total; open the entry and choose its division.
        </p>
      )}
      {!rows && !error ? <Loading label="Loading the department summary..." /> : rows && rows.length === 0 ? (
        <Empty title="No income or expenses match these filters" />
      ) : rows && (
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
          <table className="w-full text-sm min-w-[44rem]">
            <thead className="bg-slate-50/70 text-[11px] text-slate-500">
              <tr>
                <th scope="col" className="text-left font-medium px-5 py-2.5">Department / division</th>
                <th scope="col" className="text-right font-medium px-3 py-2.5">Income</th>
                <th scope="col" className="text-right font-medium px-3 py-2.5">Expense</th>
                <th scope="col" className="text-right font-medium px-5 py-2.5">Net balance</th>
              </tr>
            </thead>
            {groups.map(g => {
              const t = g.rows.reduce((a, r) => ({ i: a.i + r.income, e: a.e + r.expense }), { i: 0, e: 0 });
              return (
                <tbody key={g.name} className="divide-y divide-slate-100 border-t border-slate-100" data-testid="division-group">
                  {g.rows.map(r => (
                    <tr key={r.division} data-testid="division-row" className={r.division === 'UNCLASSIFIED' ? 'bg-amber-50/50' : undefined}>
                      <th scope="row" className="text-left px-5 py-2.5 font-semibold text-slate-900">{g.name} · {SIDE[r.division]}</th>
                      <td className="text-right px-3 py-2.5 text-emerald-700">
                        {money(r.income)}
                        <span className="block text-[10px] font-normal text-slate-400" data-testid="income-category">{g.name} {SIDE[r.division]} Income</span>
                      </td>
                      <td className="text-right px-3 py-2.5 text-rose-700">
                        {money(r.expense)}
                        <span className="block text-[10px] font-normal text-slate-400" data-testid="expense-category">{g.name} {SIDE[r.division]} Expense</span>
                      </td>
                      <td className={`text-right px-5 py-2.5 font-bold ${net(r.net)}`}>{money(r.net)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50/70" data-testid="division-total">
                    <th scope="row" className="text-left px-5 py-2.5 font-bold text-slate-900">{g.name} total</th>
                    <td className="text-right px-3 py-2.5 font-bold text-emerald-700">{money(t.i)}</td>
                    <td className="text-right px-3 py-2.5 font-bold text-rose-700">{money(t.e)}</td>
                    <td className={`text-right px-5 py-2.5 font-extrabold ${net(t.i - t.e)}`}>{money(t.i - t.e)}</td>
                  </tr>
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </section>
  );
};
