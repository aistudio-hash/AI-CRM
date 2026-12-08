import React, { useCallback, useEffect, useState } from 'react';
import type { DeskDepartmentIncome as DeskDepartmentIncomeData } from '../../../../shared/contracts';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { ErrorBanner, Loading } from '../../support-member/SupportParts';
import { money, useFinanceRefresh } from '../finance/FinanceBits';
import { userMessage } from '../../../lib/feedback/errors';
import { AddIncomeButton, ManualIncomeForm, ManualIncomeList } from './ManualIncome';

/**
 * Department Income (authorised accountant): every revenue department and, last, Other, with its verified payments, its manual income and
 * the total. Shown above the department cards, which are unchanged.
 */
export const DeskDepartmentIncome: React.FC = () => {
  const [data, setData] = useState<DeskDepartmentIncomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [key, setKey] = useState(0);

  const load = useCallback(() => {
    accountsDeskApi.departmentIncome().then(
      r => {
        setData(r);
        setError(null);
      },
      e => setError(userMessage(e))
    );
  }, []);
  useEffect(load, [load, key]);
  useFinanceRefresh(load);

  return (
    <section className="space-y-4" aria-label="Department-wise income" data-testid="desk-department-income">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Department-wise income</h2>
          <p className="text-xs text-slate-500">Verified customer payments plus income entered manually, with each department's expenses and net. Other holds income and expenses that belong to no department. The same figures appear on the Super Admin dashboard.</p>
        </div>
        <AddIncomeButton onClick={() => setAdding('')} />
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error ? (
        <Loading label="Loading department income..." />
      ) : (
        data && (
          <div className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
            <table className="w-full text-sm min-w-[52rem]">
              <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                <tr>
                  <th scope="col" className="text-left font-medium px-5 py-2.5">Department</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Verified payments</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Manual income</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Total income</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Expenses</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Net</th>
                  <th scope="col" className="px-5 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.rows.map(r => (
                  <tr key={r.departmentId ?? 'other'} data-testid={r.isOther ? 'desk-income-other' : 'desk-income-row'}>
                    <th scope="row" className="text-left px-5 py-3 font-semibold text-slate-900">
                      {r.name}
                      {r.isOther && r.categories && r.categories.length > 0 && (
                        <span className="block text-[11px] font-normal text-slate-500">{r.categories.map(c => `${c.name} ${money(c.amount)}`).join(' · ')}</span>
                      )}
                    </th>
                    <td className="text-right px-3 py-3 text-slate-700">{r.isOther ? '-' : money(r.verifiedIncome)}</td>
                    <td className="text-right px-3 py-3 text-slate-700">
                      {money(r.manualIncome)}
                      {r.manualCount > 0 && <span className="block text-[10px] text-slate-400">{r.manualCount} entr{r.manualCount === 1 ? 'y' : 'ies'}</span>}
                      {!r.isOther && ((r.manualSales ?? 0) > 0 || (r.manualSupport ?? 0) > 0) && (
                        <span className="block text-[10px] text-slate-500">Sales {money(r.manualSales ?? 0)} · Support {money(r.manualSupport ?? 0)}</span>
                      )}
                    </td>
                    <td className="text-right px-3 py-3 font-bold text-emerald-700">{money(r.income)}</td>
                    <td className="text-right px-3 py-3 text-rose-700">{money(r.expenses)}</td>
                    <td className={`text-right px-3 py-3 font-bold ${(r.net ?? r.income - r.expenses) < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{money(r.net ?? r.income - r.expenses)}</td>
                    <td className="text-right px-5 py-3">
                      <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => setAdding(r.departmentId ?? 'OTHER')} aria-label={`Add income manually to ${r.name}`}>
                        Add income
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50/70">
                  <th scope="row" className="text-left px-5 py-3 font-bold text-slate-900">All departments</th>
                  <td colSpan={2} />
                  <td className="text-right px-3 py-3 font-extrabold text-emerald-700" data-testid="desk-income-total">{money(data.total)}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
        )
      )}
      <ManualIncomeList refreshKey={key} />
      {adding !== null && <ManualIncomeForm defaultDepartment={adding} onClose={() => setAdding(null)} onSaved={() => (setAdding(null), setKey(k => k + 1))} />}
    </section>
  );
};
