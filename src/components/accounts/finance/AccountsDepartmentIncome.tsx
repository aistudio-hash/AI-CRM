import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Check, ChevronRight, Layers, Pencil, Plus, Search, X } from 'lucide-react';
import type { DepartmentFinance } from '../../../../shared/contracts';
import { accountsDeskApi, financeApi } from '../../../lib/api/endpoints';
import { toast } from '../../feedback/AppFeedback';
import { Empty, ErrorBanner, inputClass, Loading, PageHeader } from '../../support-member/SupportParts';
import { money, useFinanceRefresh } from './FinanceBits';
import { useDepartments } from './AccountsIncome';
import { DepartmentBusinessDetail } from '../../reports/DepartmentBusinessDetail';
import { MANUAL_INCOME_OTHER } from '../../../../shared/validation';
import { userMessage } from '../../../lib/feedback/errors';
import { ManualIncomeForm } from '../desk/ManualIncome';
import { DivisionSummaryTable } from './DivisionSummaryTable';
import { OtherAddMenu, OtherTransactionForm, OtherTransactionsModal } from '../desk/OtherTransactions';
import type { OtherKind } from '../../../../shared/contracts';

/**
 * The name of the Other card, with an Edit icon for the Accounts desk (20270428000200). "Other" is the bucket of income and expenses that
 * belong to no department; renaming it changes only the words shown: the bucket, its transactions and every amount stay as they are.
 */
const OtherTitle: React.FC<{ label: string; canEdit: boolean; onSaved: (label: string) => void }> = ({ label, canEdit, onSaved }) => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(label);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = () => { setValue(label); setProblem(null); setEditing(true); };
  const save = async () => {
    const next = value.trim().replace(/\s+/g, ' ');
    if (next.length < 2 || next.length > 40) { setProblem('The name must be 2 to 40 characters.'); return; }
    if (/[<>]/.test(next)) { setProblem('The name cannot contain < or >.'); return; }
    if (next === label) { setEditing(false); return; }
    setBusy(true);
    try {
      const r = await accountsDeskApi.saveOtherLabel(next);
      onSaved(r.label);
      toast.success(`Renamed to ${r.label}.`);
      setEditing(false);
    } catch (e) {
      setProblem(userMessage(e));
      toast.error(userMessage(e));
    } finally {
      setBusy(false);
    }
  };
  if (editing) {
    return (
      <form className="block" onSubmit={e => { e.preventDefault(); void save(); }} data-testid="other-label-form">
        <span className="flex items-center gap-1">
          <input
            autoFocus
            aria-label="Name of the Other card"
            aria-invalid={!!problem}
            className="min-w-0 flex-1 px-2 py-1 rounded-lg border border-slate-300 text-sm font-bold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            maxLength={40}
            value={value}
            disabled={busy}
            onChange={e => { setValue(e.target.value); setProblem(null); }}
            onKeyDown={e => e.key === 'Escape' && !busy && setEditing(false)}
            data-testid="other-label-input"
          />
          <button type="submit" disabled={busy} aria-label="Save the name" data-testid="other-label-save" className="w-7 h-7 rounded-lg bg-violet-600 text-white flex items-center justify-center hover:bg-violet-700 disabled:opacity-60">
            <Check className="w-4 h-4" aria-hidden="true" />
          </button>
          <button type="button" disabled={busy} onClick={() => setEditing(false)} aria-label="Cancel renaming" data-testid="other-label-cancel" className="w-7 h-7 rounded-lg border border-slate-300 text-slate-600 flex items-center justify-center hover:bg-slate-50">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </span>
        {problem && <span role="alert" className="block text-[11px] text-rose-700 mt-1">{problem}</span>}
      </form>
    );
  }
  return (
    <span className="flex items-center gap-1.5">
      <span className="block text-base font-bold font-heading text-slate-900 truncate" data-testid="other-label">{label}</span>
      {canEdit && (
        <button type="button" onClick={start} aria-label={`Rename ${label}`} data-testid="other-label-edit" className="shrink-0 w-6 h-6 rounded-md text-slate-500 hover:text-violet-700 hover:bg-violet-50 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </span>
  );
};

/**
 * Department Income: one box per department in the CRM, with that department's
 * own earnings (verified customer payments and manual income) and its expenses, then
 * Other (20270421000100: income and expenses that belong to no department). For the
 * Accounts staff (`desk`, every Accounts staff member since 20270423000100) each box has "+ Add Income"; the
 * Other box has a "+" (Add Income / Add Expense) and View Details, where every Other
 * transaction can be edited (20270422000100).
 */
export const AccountsDepartmentIncome: React.FC<{ extra?: React.ReactNode; desk?: boolean }> = ({ extra, desk = false }) => {
  const departments = useDepartments();
  const [rows, setRows] = useState<DepartmentFinance[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // the department (or OTHER) whose income is being added
  const [adding, setAdding] = useState<string | null>(null);
  // Other (20270422000100): a new income / expense, or the list of every Other transaction
  const [otherAdding, setOtherAdding] = useState<OtherKind | null>(null);
  const [otherDetails, setOtherDetails] = useState(false);
  // the stored name of the Other card ('Other' until renamed, and before migration 20270428000200)
  const [otherLabel, setOtherLabel] = useState('Other');
  useEffect(() => { accountsDeskApi.otherLabel().then(r => setOtherLabel(r.label), () => undefined); }, []);

  const load = useCallback(() => {
    financeApi.departments().then(
      r => {
        setRows(r);
        setError(null);
      },
      e => setError(userMessage(e))
    );
  }, []);
  useEffect(load, [load]);
  useFinanceRefresh(load);

  const look = useMemo(() => new Map(departments.map(d => [d.id, d])), [departments]);
  const q = search.trim().toLowerCase();
  const shown = (rows ?? []).filter(r => !q || (r.isOther ? otherLabel : r.name).toLowerCase().includes(q) || (r.isOther && r.name.toLowerCase().includes(q)));

  // One department opened: its Sales team and Support team business. Back returns to these cards.
  const selected = selectedId ? (rows ?? []).find(r => r.departmentId === selectedId) : undefined;
  if (selected && selected.departmentId) {
    const meta = look.get(selected.departmentId);
    return <DepartmentBusinessDetail department={{ ...selected, departmentId: selected.departmentId }} accent={meta?.accentColor} logoUrl={meta?.logoUrl} onBack={() => setSelectedId(null)} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Department Income" subtitle="Each department's own earnings and expenses, from verified customer payments and recorded expenses. Open a department to see its Sales team and Support team business." />
      {/* the authorised accountant's department-wise income with manual entries and Other (20270323000100) */}
      {extra}
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!rows && !error ? (
        <Loading label="Loading departments..." />
      ) : rows && rows.length === 0 ? (
        <Empty title="No departments found" hint="Departments appear here once they are set up in the CRM." />
      ) : (
        rows && (
          <>
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4">
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search department..."
                  aria-label="Search department"
                  className={`${inputClass} pl-9`}
                />
              </div>
            </div>
            <DivisionSummaryTable />
            {shown.length === 0 ? (
              <Empty title="No department matches your search" />
            ) : (
              <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5" aria-label="Department earnings and expenses">
                {shown.map(r => {
                  const meta = r.departmentId ? look.get(r.departmentId) : undefined;
                  const accent = r.isOther ? '#7c3aed' : meta?.accentColor || '#64748b';
                  const empty = r.incomeCount === 0 && r.expenseCount === 0;
                  const net = r.net ?? r.income - r.expenses;
                  const body = (
                    <>
                      <div className="h-1 w-full absolute top-0 left-0 right-0" style={{ backgroundColor: accent }} aria-hidden="true" />
                      {/* the Other card's + button sits at the top right: the title never runs under it */}
                      <div className={`flex items-center gap-3 pt-1 ${r.isOther && desk ? 'pr-11' : ''}`}>
                        {meta?.logoUrl ? (
                          <div className="w-10 h-10 rounded-xl bg-slate-50 p-1 border border-slate-200 flex items-center justify-center shrink-0">
                            <img src={meta.logoUrl} alt="" className="max-h-full max-w-full object-contain" />
                          </div>
                        ) : (
                          <div className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0" style={{ backgroundColor: accent }} aria-hidden="true">
                            {r.isOther ? <Layers className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
                          </div>
                        )}
                        <span className="min-w-0">
                          {r.isOther
                            ? <OtherTitle label={otherLabel} canEdit={desk} onSaved={setOtherLabel} />
                            : <span className="block text-base font-bold font-heading text-slate-900 truncate">{r.name}</span>}
                          {r.isOther && <span className="block text-[11px] text-slate-500">Income and expenses that belong to no department</span>}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 rounded-xl bg-slate-50 border border-slate-100 text-center font-mono">
                        <div className="p-3">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Earnings</span>
                          <p className="text-sm sm:text-base font-bold text-emerald-700" data-testid="dept-earnings">
                            {money(r.income)}
                          </p>
                          <span className="text-[10px] text-slate-400">
                            {r.manualCount ? `${r.verifiedCount ?? 0} verified, ${r.manualCount} manual` : `${r.incomeCount} verified payment${r.incomeCount === 1 ? '' : 's'}`}
                          </span>
                        </div>
                        <div className="p-3 border-l border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Expenses</span>
                          <p className="text-sm sm:text-base font-bold text-rose-700" data-testid="dept-expenses">
                            {money(r.expenses)}
                          </p>
                          <span className="text-[10px] text-slate-400">
                            {r.expenseCount} record{r.expenseCount === 1 ? '' : 's'}
                            {r.expensesPending > 0 ? `, ${money(r.expensesPending)} pending` : ''}
                          </span>
                        </div>
                        <div className="p-3 border-l border-slate-200">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">Net</span>
                          <p className={`text-sm sm:text-base font-bold ${net < 0 ? 'text-rose-700' : 'text-slate-900'}`} data-testid="dept-net">
                            {money(net)}
                          </p>
                        </div>
                      </div>
                      {!r.isOther && ((r.manualSales ?? 0) > 0 || (r.manualSupport ?? 0) > 0) && (
                        <p className="text-[11px] text-slate-500 text-center" data-testid="dept-manual-sides">
                          Manual income: Sales {money(r.manualSales ?? 0)} · Support {money(r.manualSupport ?? 0)}
                        </p>
                      )}
                      {empty && <p className="text-[11px] text-slate-400 text-center">No income or expense records yet.</p>}
                    </>
                  );
                  return (
                    <li key={r.departmentId ?? 'other'} aria-label={r.isOther ? otherLabel : r.name} data-testid={r.isOther ? 'department-box-other' : 'department-box'} className="list-none bg-white rounded-2xl border border-slate-200 shadow-xs hover:shadow-md transition-all relative overflow-hidden flex flex-col">
                      {r.departmentId ? (
                        <button
                          type="button"
                          onClick={() => setSelectedId(r.departmentId)}
                          aria-label={`Open ${r.name}: Sales and Support business`}
                          className="w-full text-left p-5 pb-3 space-y-4 relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-2xl"
                        >
                          {body}
                          <span className="flex items-center justify-between text-[13px] font-bold text-blue-700 pt-1">
                            View Details <span className="font-normal text-slate-500">(Sales and Support business)</span> <ChevronRight className="w-4 h-4 ml-auto" aria-hidden="true" />
                          </span>
                        </button>
                      ) : (
                        <div className="p-5 pb-3 space-y-4 relative">
                          {body}
                          {desk && r.isOther && (
                            <div className="absolute top-4 right-4">
                              <OtherAddMenu onPick={setOtherAdding} />
                            </div>
                          )}
                        </div>
                      )}
                      {desk && r.isOther && (
                        <div className="px-5 pb-4 mt-auto">
                          <button
                            type="button"
                            onClick={() => setOtherDetails(true)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-violet-200 bg-violet-50 text-violet-800 text-xs font-bold hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                            data-testid="other-view-details"
                          >
                            View Details <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                      {desk && !r.isOther && (
                        <div className="px-5 pb-4 mt-auto">
                          <button
                            type="button"
                            onClick={() => setAdding(r.departmentId ?? MANUAL_INCOME_OTHER)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                            aria-label={`Add income to ${r.name}`}
                            data-testid="dept-add-income"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add Income
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-[11px] text-slate-400">Company-wide expenses that are booked neither to a department nor to Other are counted in Account Overview only.</p>
          </>
        )
      )}
      {otherAdding && <OtherTransactionForm kind={otherAdding} onClose={() => setOtherAdding(null)} onSaved={() => (setOtherAdding(null), load())} />}
      {otherDetails && <OtherTransactionsModal onClose={() => (setOtherDetails(false), load())} />}
      {adding !== null && <ManualIncomeForm defaultDepartment={adding} onClose={() => setAdding(null)} onSaved={() => (setAdding(null), load())} />}
    </div>
  );
};
