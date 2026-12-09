import React, { useCallback, useEffect, useRef, useState } from 'react';
import { History, Pencil, Plus, Trash2 } from 'lucide-react';
import type { CustomerLedgerRow, ExpenseSide, ManualIncomeEntry, ManualIncomePage } from '../../../../shared/contracts';
import { INCOME_CATEGORIES, MANUAL_INCOME_OTHER, manualIncomeEditSchema } from '../../../../shared/validation';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, FormField, inputClass, Loading, Modal, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, notifyFinanceChanged, todayIso, useFinanceRefresh } from '../finance/FinanceBits';
import { toast } from '../../feedback/AppFeedback';
import { userMessage } from '../../../lib/feedback/errors';
import { methodLabel, newRequestId, PAYMENT_METHODS, primaryBtn, secondaryBtn, useDebounced } from './deskShared';
import { FinanceDocumentField, type FinanceDocumentValue } from './FinanceDocumentField';
import { TransactionHistory } from './TransactionHistory';

const PAGE = 10;
// the payment modes live in deskShared (the history list reads them too); kept exported here for the screens that import them from this file
export { methodLabel, PAYMENT_METHODS };
export const SIDE_LABEL: Record<ExpenseSide, string> = { SALES: 'Sales', SUPPORT: 'Support' };

/** The revenue departments with the sides each has (from the database: a Support-side department such as Wabatalk has only Support). */
export function useDepartmentSides(): { id: string; name: string; sides: ExpenseSide[] }[] | null {
  const [items, setItems] = useState<{ id: string; name: string; sides: ExpenseSide[] }[] | null>(null);
  useEffect(() => {
    let live = true;
    accountsDeskApi.expenseCategories().then(
      r => live && setItems(r.departments.map(d => ({ id: d.departmentId, name: d.name, sides: d.sides }))),
      () => live && setItems([])
    );
    return () => {
      live = false;
    };
  }, []);
  return items;
}

/** An existing CRM customer, searched in the Customers ledger (every department the accountant may see); nothing new is created. */
const CustomerPicker: React.FC<{ value: { id: string; name: string } | null; onChange: (c: { id: string; name: string } | null) => void; error?: string }> = ({
  value,
  onChange,
  error
}) => {
  const [term, setTerm] = useState('');
  const [items, setItems] = useState<CustomerLedgerRow[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const q = useDebounced(term.trim());
  useEffect(() => {
    if (value || q.length < 2) return setItems(null);
    let live = true;
    accountsDeskApi.customerLedger({ search: q, pageSize: 8 }).then(
      r => live && (setItems(r.items), setFailed(null)),
      e => live && (setItems([]), setFailed(userMessage(e)))
    );
    return () => {
      live = false;
    };
  }, [q, value]);
  if (value) {
    return (
      <div className="space-y-1">
        <span className="block text-xs font-semibold text-slate-700">Customer</span>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm" data-testid="mi-customer-chosen">
          <span className="font-semibold text-emerald-900 truncate">{value.name}</span>
          <button type="button" className="text-xs font-semibold text-slate-600 hover:underline" onClick={() => onChange(null)} aria-label={`Change the customer (${value.name})`}>
            Change
          </button>
        </div>
        {error && <p className="text-xs text-rose-700" role="alert">{error}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <FormField label="Customer (existing CRM customer)" htmlFor="mi-customer-search" error={error} hint="Type at least 2 letters of the name, company or phone. Leave empty to type the payer below.">
        <input id="mi-customer-search" type="search" className={inputClass} value={term} onChange={e => setTerm(e.target.value)} autoComplete="off" data-testid="mi-customer-search" />
      </FormField>
      {failed && <p className="text-xs text-rose-700">{failed}</p>}
      {items && items.length === 0 && !failed && <p className="text-xs text-slate-500">No customer matches. Type the payer name below instead.</p>}
      {items && items.length > 0 && (
        <ul className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100" aria-label="Matching customers">
          {items.map(c => (
            <li key={c.customerId}>
              <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50" onClick={() => onChange({ id: c.customerId, name: c.name })} data-testid="mi-customer-option">
                <span className="font-semibold text-slate-900">{c.name}</span>
                <span className="block text-[11px] text-slate-500">{[c.company, c.department, c.phone].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/**
 * The Add Income / Edit Income form (20270423000100): department (or Other with its name), Sales or Support where the department has both,
 * income title, an existing customer or the payer's name, amount, income category, payment date, payment mode, transaction reference,
 * description and an optional supporting document. The database checks every rule again, and an edit is audited with before and after.
 */
export const ManualIncomeForm: React.FC<{
  defaultDepartment?: string;
  defaultDivision?: ExpenseSide;
  existing?: ManualIncomeEntry;
  onClose: () => void;
  onSaved: (e: ManualIncomeEntry) => void;
}> = ({ defaultDepartment = '', defaultDivision, existing, onClose, onSaved }) => {
  const departments = useDepartmentSides();
  const [department, setDepartment] = useState(existing ? existing.departmentId ?? MANUAL_INCOME_OTHER : defaultDepartment);
  const [division, setDivision] = useState<ExpenseSide | ''>(existing?.division ?? defaultDivision ?? '');
  const [otherName, setOtherName] = useState(existing?.otherName ?? '');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(
    existing?.customerId ? { id: existing.customerId, name: existing.customerName ?? existing.clientName ?? 'Customer' } : null
  );
  const [clientName, setClientName] = useState(existing && !existing.customerId ? existing.clientName ?? existing.source : '');
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [category, setCategory] = useState(existing?.category ?? '');
  const [date, setDate] = useState(existing?.date ?? todayIso());
  const [method, setMethod] = useState(existing?.paymentMethod ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [reference, setReference] = useState(existing?.reference ?? '');
  const [doc, setDoc] = useState<FinanceDocumentValue | null>(existing?.document ? { id: existing.document.id, name: existing.document.name } : null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // one id per opened form: a double click or a retry saves the entry once
  const requestId = useRef(newRequestId());
  const sides = department && department !== MANUAL_INCOME_OTHER ? departments?.find(d => d.id === department)?.sides ?? [] : [];
  // a department with one side takes it; another department clears a side it does not have
  useEffect(() => {
    if (sides.length === 1) setDivision(sides[0]);
    else if (division && departments && !sides.includes(division)) setDivision('');
  }, [department, departments]);
  // a category saved before the list existed stays choosable
  const categories: string[] = category && !(INCOME_CATEGORIES as readonly string[]).includes(category) ? [...INCOME_CATEGORIES, category] : [...INCOME_CATEGORIES];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || uploading) return;
    const parsed = manualIncomeEditSchema.safeParse({
      department,
      otherName: department === MANUAL_INCOME_OTHER ? otherName : null,
      division: department === MANUAL_INCOME_OTHER ? null : division || null,
      title,
      customerId: customer?.id ?? null,
      clientName: customer ? undefined : clientName.trim() || undefined,
      amount: amount === '' ? undefined : Number(amount),
      category,
      date,
      paymentMethod: method || undefined,
      reference,
      description,
      documentId: doc?.id ?? null,
      requestId: requestId.current
    });
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0] ?? '')] ||= i.message;
    if (!department) next.department = 'Choose the department.';
    if (department === MANUAL_INCOME_OTHER && otherName.trim().length < 2) next.otherName ||= 'Type the Other income category name.';
    if (sides.length > 1 && !division) next.division = 'Choose Sales or Support.';
    if (!parsed.success || Object.keys(next).length) {
      setFields(next);
      return setError('Please fix the highlighted fields.');
    }
    setFields({});
    setError(null);
    setBusy(true);
    try {
      const saved = await accountsDeskApi.saveManualIncome(existing?.id ?? null, parsed.data);
      notifyFinanceChanged();
      toast.success(
        existing ? 'Income updated. The totals now use the new values.' : saved.replayed ? 'This income was already saved.' : `Income of ${money(saved.amount)} added to ${saved.isOther ? 'Other' : saved.department}.`
      );
      onSaved(saved);
    } catch (err) {
      setError(userMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={existing ? 'Edit Income' : 'Add Income'} onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="space-y-4" noValidate data-testid="manual-income-form">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Department" htmlFor="mi-dept" required error={fields.department}>
            <select id="mi-dept" className={inputClass} value={department} onChange={e => setDepartment(e.target.value)} disabled={!departments}>
              <option value="">{departments ? 'Choose a department' : 'Loading...'}</option>
              {(departments ?? []).map(d => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
              <option value={MANUAL_INCOME_OTHER}>Other</option>
            </select>
          </FormField>
          {department && department !== MANUAL_INCOME_OTHER && (
            <FormField label="Business type (Sales or Support)" htmlFor="mi-side" required error={fields.division}>
              <select id="mi-side" className={inputClass} value={division} onChange={e => setDivision(e.target.value as ExpenseSide | '')} disabled={sides.length <= 1}>
                {sides.length !== 1 && <option value="">Choose</option>}
                {sides.map(s => (
                  <option key={s} value={s}>
                    {SIDE_LABEL[s]}
                  </option>
                ))}
              </select>
            </FormField>
          )}
          {department === MANUAL_INCOME_OTHER && (
            <FormField label="Other income name" htmlFor="mi-other" required error={fields.otherName}>
              <input id="mi-other" className={inputClass} maxLength={80} value={otherName} onChange={e => setOtherName(e.target.value)} placeholder="e.g. Consulting, Interest" />
            </FormField>
          )}
        </div>
        <FormField label="Income title" htmlFor="mi-title" required error={fields.title}>
          <input id="mi-title" className={inputClass} maxLength={120} value={title} onChange={e => setTitle(e.target.value)} autoComplete="off" placeholder="e.g. Website setup fee" />
        </FormField>
        <CustomerPicker value={customer} onChange={setCustomer} error={fields.customerId} />
        {!customer && (
          <FormField label="Payer name (if not a CRM customer)" htmlFor="mi-client" error={fields.clientName}>
            <input id="mi-client" className={inputClass} maxLength={200} value={clientName} onChange={e => setClientName(e.target.value)} autoComplete="off" />
          </FormField>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Income amount (₹)" htmlFor="mi-amount" required error={fields.amount}>
            <input id="mi-amount" type="number" min={0.01} step="0.01" inputMode="decimal" className={inputClass} value={amount} onChange={e => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Income category" htmlFor="mi-category" required error={fields.category}>
            <select id="mi-category" className={inputClass} value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">Choose</option>
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Payment date" htmlFor="mi-date" required error={fields.date}>
            <input id="mi-date" type="date" max={todayIso()} className={inputClass} value={date} onChange={e => setDate(e.target.value)} />
          </FormField>
          <FormField label="Payment mode" htmlFor="mi-method" required error={fields.paymentMethod}>
            <select id="mi-method" className={inputClass} value={method} onChange={e => setMethod(e.target.value)}>
              <option value="">Choose</option>
              {PAYMENT_METHODS.map(m => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <FormField label="Transaction reference (optional)" htmlFor="mi-ref" error={fields.reference} hint="A reference already recorded as a customer payment or invoice is refused, so the same money is never counted twice.">
          <input id="mi-ref" className={inputClass} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} />
        </FormField>
        <FormField label="Description (optional)" htmlFor="mi-desc" error={fields.description}>
          <textarea id="mi-desc" rows={2} maxLength={500} className={inputClass} value={description} onChange={e => setDescription(e.target.value)} />
        </FormField>
        <FinanceDocumentField id="mi-doc" value={doc} onChange={setDoc} onBusy={setUploading} disabled={busy} testIdPrefix="mi" />
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryBtn} disabled={busy || uploading}>
            {busy ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export const AddIncomeButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className={primaryBtn} onClick={onClick} data-testid="add-income-manually">
    <Plus className="w-4 h-4" aria-hidden="true" /> Add Income
  </button>
);

/** The manually entered income, newest first, with its total. A wrong entry is removed with a reason (kept in the history). */
export const ManualIncomeList: React.FC<{ refreshKey?: number }> = ({ refreshKey = 0 }) => {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ManualIncomePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ManualIncomeEntry | null>(null);
  const [editing, setEditing] = useState<ManualIncomeEntry | null>(null);
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(() => {
    const n = ++seq.current;
    accountsDeskApi.manualIncome({ page, pageSize: PAGE }).then(
      r => {
        if (n !== seq.current) return;
        setData(r);
        setError(null);
      },
      e => n === seq.current && setError(userMessage(e))
    );
  }, [page]);
  useEffect(load, [load, refreshKey]);
  useFinanceRefresh(load);

  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden" aria-label="Manually entered income">
      <div className="px-5 py-3 flex items-center justify-between text-xs border-b border-slate-100">
        <span className="font-bold text-slate-800 text-sm">Manually entered income</span>
        {data && (
          <span className="font-bold text-emerald-700" data-testid="manual-income-sum">
            {data.total} entr{data.total === 1 ? 'y' : 'ies'} · Total {money(data.sum)}
          </span>
        )}
      </div>
      {error && (
        <div className="p-4">
          <ErrorBanner message={error} onRetry={load} />
        </div>
      )}
      {!data && !error ? (
        <Loading label="Loading manual income..." />
      ) : data && data.items.length === 0 ? (
        <p className="px-5 py-6 text-sm text-slate-500" role="status">
          No income has been entered manually yet.
        </p>
      ) : (
        data && (
          <>
            <ul className="divide-y divide-slate-100" aria-label="Manual income records">
              {data.items.map(m => (
                <li key={m.id} className="px-5 py-3 space-y-2" data-testid="manual-income-row">
                  <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.6fr)_minmax(0,1fr)_auto] gap-1 md:gap-4 items-center">
                    <span className="text-xs text-slate-600">{fmtDay(m.date)}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900 truncate">{m.title || (m.isOther ? `Other: ${m.otherName}` : m.department)}</span>
                      <span className="block text-[11px] text-slate-500 truncate">
                        {[m.isOther ? `Other: ${m.otherName}` : `${m.department}${m.division ? ` – ${SIDE_LABEL[m.division]}` : ''}`, m.category, m.customerName ?? m.clientName ?? m.source]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {(m.editCount ?? 0) > 0 && (
                        <span className="block text-[10px] text-slate-400">
                          Edited {m.editCount} time{m.editCount === 1 ? '' : 's'}, last by {m.updatedBy ?? '-'}
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-slate-600 min-w-0">
                      <Badge tone={m.isOther ? 'violet' : 'blue'}>{m.paymentMethod ? methodLabel(m.paymentMethod) : m.source}</Badge>
                      {m.reference && <span className="block mt-0.5 text-[11px] text-slate-500 truncate">Ref {m.reference}</span>}
                    </span>
                    <span className="text-sm font-bold text-emerald-700 md:text-right">{money(m.amount)}</span>
                    <span className="flex md:justify-end gap-1">
                      <button type="button" className={secondaryBtn} onClick={() => setEditing(m)} aria-label={`Edit income entry of ${money(m.amount)}`} data-testid="manual-income-edit">
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Edit
                      </button>
                      <button
                        type="button"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                        aria-label={`History of the income entry of ${money(m.amount)}`}
                        aria-expanded={historyOf === m.id}
                        onClick={() => setHistoryOf(h => (h === m.id ? null : m.id))}
                        data-testid="manual-income-history-toggle"
                      >
                        <History className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <button type="button" className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700" aria-label={`Remove income entry of ${money(m.amount)}`} onClick={() => setRemoving(m)}>
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                  {historyOf === m.id && <TransactionHistory kind="INCOME" id={m.id} version={m.editCount ?? 0} testId="manual-income-history" />}
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
          </>
        )
      )}
      {removing && <VoidDialog entry={removing} onClose={() => setRemoving(null)} onDone={() => (setRemoving(null), load())} />}
      {editing && <ManualIncomeForm existing={editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), load())} />}
    </section>
  );
};

const VoidDialog: React.FC<{ entry: ManualIncomeEntry; onClose: () => void; onDone: () => void }> = ({ entry, onClose, onDone }) => {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) return setError('Give the reason (at least 3 characters).');
    setBusy(true);
    try {
      await accountsDeskApi.voidManualIncome(entry.id, reason.trim());
      notifyFinanceChanged();
      toast.success('Income entry removed from the totals.');
      onDone();
    } catch (err) {
      setError(userMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal title="Remove income entry" onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="text-sm text-slate-600">
          {money(entry.amount)} on {fmtDay(entry.date)} ({entry.isOther ? `Other: ${entry.otherName}` : entry.department}) will no longer be counted in income. The entry and your reason stay in the history.
        </p>
        <FormField label="Reason" htmlFor="mi-void-reason" required>
          <textarea id="mi-void-reason" rows={2} maxLength={500} className={inputClass} value={reason} onChange={e => setReason(e.target.value)} />
        </FormField>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryBtn} disabled={busy}>
            {busy ? 'Removing...' : 'Remove'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

/** Income page block: the button and the list. */
export const ManualIncomeSection: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <div className="space-y-3" data-testid="manual-income-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500 max-w-xl">Income received outside the customer payment workflow. It is added to the department's income and to your total income.</p>
        <AddIncomeButton onClick={() => setOpen(true)} />
      </div>
      <ManualIncomeList refreshKey={key} />
      {open && <ManualIncomeForm onClose={() => setOpen(false)} onSaved={() => (setOpen(false), setKey(k => k + 1))} />}
    </div>
  );
};
