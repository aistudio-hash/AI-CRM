import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { DeskExpenseCategories, DeskExpensesPage, ExpenseSide } from '../../../../shared/contracts';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { ErrorBanner, inputClass, Loading, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, notifyFinanceChanged, useFinanceRefresh } from '../finance/FinanceBits';
import { toast } from '../../feedback/AppFeedback';
import { userMessage } from '../../../lib/feedback/errors';
import { useDebounced } from './deskShared';

const PAGE = 10;
export const SIDE_LABEL: Record<ExpenseSide, string> = { SALES: 'Sales', SUPPORT: 'Support' };
type Filter = { departmentId?: string; division?: ExpenseSide | 'UNSET'; other?: boolean };
/** the filter value of the expenses booked to Other (20270421000100) */
const OTHER = 'OTHER';
const encode = (f: Filter) => `${f.departmentId ?? ''}|${f.division ?? ''}`;
const decode = (v: string): Filter => {
  if (v === OTHER) return { other: true };
  const [d, s] = v.split('|');
  return { departmentId: d || undefined, division: (s || undefined) as Filter['division'] };
};

/**
 * Expenses by department AND side (authorised accountant): "Wabastore (Sales)" and "Wabastore (Support)" are separate filters with separate
 * totals. Expenses recorded before sides existed are listed as "side not set" until a side is chosen for them here.
 */
export const DeskExpenseSides: React.FC = () => {
  const [cats, setCats] = useState<DeskExpenseCategories | null>(null);
  const [filter, setFilter] = useState('|');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DeskExpensesPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const term = useDebounced(search.trim());
  const seq = useRef(0);
  const f = decode(filter);

  const loadCats = useCallback(() => {
    accountsDeskApi.expenseCategories().then(setCats, e => setError(userMessage(e)));
  }, []);
  const load = useCallback(() => {
    const n = ++seq.current;
    accountsDeskApi.expenses({ ...decode(filter), search: term || undefined, page, pageSize: PAGE }).then(
      r => {
        if (n !== seq.current) return;
        setData(r);
        setError(null);
      },
      e => n === seq.current && setError(userMessage(e))
    );
  }, [filter, term, page]);
  useEffect(loadCats, [loadCats]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [filter, term]);
  useFinanceRefresh(useCallback(() => (loadCats(), load()), [loadCats, load]));

  const options = useMemo(
    () =>
      (cats?.departments ?? []).flatMap(d => [
        ...d.sides.map(s => ({ value: encode({ departmentId: d.departmentId, division: s }), label: `${d.name} – ${SIDE_LABEL[s]}` })),
        ...(d.unsetCount > 0 ? [{ value: encode({ departmentId: d.departmentId, division: 'UNSET' }), label: `${d.name} – side not set` }] : [])
      ]),
    [cats]
  );

  const setSide = async (id: string, division: ExpenseSide | null) => {
    if (busy) return;
    setBusy(id);
    try {
      await accountsDeskApi.setExpenseSide(id, division);
      toast.success(division ? `Marked as ${SIDE_LABEL[division]}.` : 'Side cleared.');
      notifyFinanceChanged();
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(null);
      loadCats();
      load();
    }
  };

  return (
    <section className="space-y-4" aria-label="Expenses by Sales and Support" data-testid="desk-expense-sides">
      <div>
        <h2 className="text-sm font-bold text-slate-900">Expenses by department, Sales and Support</h2>
        <p className="text-xs text-slate-500">Sales and Support are kept apart even within the same department. A department's total is its Sales, Support and not-yet-set parts; Other is outside the departments; the company total counts each expense once.</p>
      </div>
      {error && <ErrorBanner message={error} onRetry={() => (loadCats(), load())} />}
      {!cats ? (
        !error && <Loading label="Loading expense totals..." />
      ) : (
        <div className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
          <table className="w-full text-sm min-w-[38rem]" aria-label="Expense totals by department and side">
            <thead className="bg-slate-50/70 text-[11px] text-slate-500">
              <tr>
                <th scope="col" className="text-left font-medium px-5 py-2.5">Department</th>
                <th scope="col" className="text-right font-medium px-3 py-2.5">Sales</th>
                <th scope="col" className="text-right font-medium px-3 py-2.5">Support</th>
                <th scope="col" className="text-right font-medium px-3 py-2.5">Side not set</th>
                <th scope="col" className="text-right font-medium px-5 py-2.5">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cats.departments.map(d => (
                <tr key={d.departmentId} data-testid="desk-expense-total-row">
                  <th scope="row" className="text-left px-5 py-2.5 font-semibold text-slate-900">{d.name}</th>
                  <td className="text-right px-3 py-2.5">{d.sides.includes('SALES') ? <button type="button" className="hover:underline" onClick={() => setFilter(encode({ departmentId: d.departmentId, division: 'SALES' }))}>{money(d.sales)}</button> : '-'}</td>
                  <td className="text-right px-3 py-2.5">{d.sides.includes('SUPPORT') ? <button type="button" className="hover:underline" onClick={() => setFilter(encode({ departmentId: d.departmentId, division: 'SUPPORT' }))}>{money(d.support)}</button> : '-'}</td>
                  <td className="text-right px-3 py-2.5 text-slate-500">{d.unsetCount > 0 ? <button type="button" className="hover:underline" onClick={() => setFilter(encode({ departmentId: d.departmentId, division: 'UNSET' }))}>{money(d.unset)}</button> : money(0)}</td>
                  <td className="text-right px-5 py-2.5 font-bold text-rose-700">{money(d.total)}</td>
                </tr>
              ))}
            </tbody>
            {cats.other && (
              <tbody>
                <tr className="border-t border-slate-100" data-testid="desk-expense-other-row">
                  <th scope="row" className="text-left px-5 py-2.5 font-semibold text-slate-900">
                    Other <span className="font-normal text-[11px] text-slate-500">(no department, no side)</span>
                  </th>
                  <td colSpan={3} className="text-right px-3 py-2.5 text-slate-500 text-xs">
                    {cats.other.count} expense{cats.other.count === 1 ? '' : 's'}
                  </td>
                  <td className="text-right px-5 py-2.5 font-bold text-rose-700">
                    <button type="button" className="hover:underline" onClick={() => setFilter(OTHER)}>
                      {money(cats.other.total)}
                    </button>
                  </td>
                </tr>
              </tbody>
            )}
            <tfoot>
              <tr className="bg-slate-50/70 text-xs">
                <th scope="row" className="text-left px-5 py-2.5 font-bold text-slate-900">Company (each expense once)</th>
                <td colSpan={3} className="text-right px-3 py-2.5 text-slate-500">of which company-wide (no department): {money(cats.companyWide)}</td>
                <td className="text-right px-5 py-2.5 font-extrabold text-rose-700" data-testid="desk-expense-company-total">{money(cats.companyTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <select aria-label="Filter expenses by department and side" className={inputClass} value={filter} onChange={e => setFilter(e.target.value)} data-testid="desk-expense-filter">
          <option value="|">All departments, Sales and Support</option>
          <option value="|UNSET">Every expense whose side is not set</option>
          {options.map(o => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {cats?.other && <option value={OTHER}>Other</option>}
        </select>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input type="search" aria-label="Search expenses" placeholder="Search description or category..." className={`${inputClass} pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
      </div>
      {!data && !error ? (
        <Loading label="Loading expenses..." />
      ) : data && data.items.length === 0 ? (
        <p className="text-sm text-slate-500 bg-white border border-dashed border-slate-300 rounded-2xl px-5 py-4" role="status">
          No expenses in this selection.
        </p>
      ) : (
        data && (
          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
            <div className="px-5 py-3 flex items-center justify-between text-xs border-b border-slate-100">
              <span className="text-slate-500">{data.total} expense{data.total === 1 ? '' : 's'}</span>
              <span className="font-bold text-rose-700" data-testid="desk-expense-sum">
                Total {money(data.sum)}
              </span>
            </div>
            <ul className="divide-y divide-slate-100" aria-label="Expenses in this selection">
              {data.items.map(x => {
                const sides = x.departments.length
                  ? (['SALES', 'SUPPORT'] as ExpenseSide[]).filter(s => x.departments.every(d => d.sides.includes(s)))
                  : [];
                return (
                  <li key={x.id} className="grid grid-cols-1 md:grid-cols-[minmax(0,0.8fr)_minmax(0,2fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.1fr)] gap-1 md:gap-4 items-center px-5 py-3" data-testid="desk-expense-row">
                    <span className="text-xs text-slate-600">{fmtDay(x.date)}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900 truncate">{x.description}</span>
                      <span className="block text-[11px] text-slate-500 truncate">{x.category}</span>
                    </span>
                    <span className="text-xs text-slate-700 min-w-0 truncate">
                      {x.isOther ? 'Other' : x.departments.length ? x.departments.map(d => d.department).join(', ') : 'Company-wide'}
                      {x.division && (
                        <span className="ml-1">
                          <Badge tone={x.division === 'SALES' ? 'blue' : 'violet'}>{SIDE_LABEL[x.division]}</Badge>
                        </span>
                      )}
                    </span>
                    <span className="text-sm font-bold text-rose-700 md:text-right">
                      {money(f.departmentId ? x.part : x.amount)}
                      {f.departmentId && x.part !== x.amount && <span className="block text-[10px] font-normal text-slate-400">of {money(x.amount)}</span>}
                    </span>
                    <span className="flex md:justify-end">
                      {sides.length > 0 ? (
                        <select
                          aria-label={`Side of ${x.description}`}
                          className={`${inputClass} !w-auto !py-1 text-xs`}
                          value={x.division ?? ''}
                          disabled={busy === x.id}
                          onChange={e => void setSide(x.id, (e.target.value || null) as ExpenseSide | null)}
                        >
                          <option value="">Side not set</option>
                          {sides.map(s => (
                            <option key={s} value={s}>
                              {SIDE_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-[11px] text-slate-400">No side</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            <Pager page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
          </div>
        )
      )}
    </section>
  );
};
