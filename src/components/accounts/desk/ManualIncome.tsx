import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ExpenseSide, ManualIncomeEntry, ManualIncomePage } from '../../../../shared/contracts';
import { MANUAL_INCOME_OTHER, manualIncomeSchema, type ManualIncomeInput } from '../../../../shared/validation';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, FormField, inputClass, Loading, Modal, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, notifyFinanceChanged, todayIso, useFinanceRefresh } from '../finance/FinanceBits';
import { toast } from '../../feedback/AppFeedback';
import { userMessage } from '../../../lib/feedback/errors';
import { newRequestId, primaryBtn, secondaryBtn } from './deskShared';

const PAGE = 10;
export const PAYMENT_METHODS: { value: ManualIncomeInput['paymentMethod']; label: string }[] = [
  { value: 'BANK_TRANSFER', label: 'Bank transfer' }, { value: 'UPI', label: 'UPI' }, { value: 'CASH', label: 'Cash' },
  { value: 'CHEQUE', label: 'Cheque' }, { value: 'CARD', label: 'Card' }, { value: 'OTHER', label: 'Other' }
];
export const methodLabel = (m?: string | null) => PAYMENT_METHODS.find(x => x.value === m)?.label ?? m ?? '';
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

/**
 * The "Add Income Manually" form: department (or Other with its name), Sales or Support where the department has both, client, amount,
 * payment date, payment method, transaction reference and description. The database checks every rule again (20270420000100).
 */
export const ManualIncomeForm: React.FC<{ defaultDepartment?: string; defaultDivision?: ExpenseSide; onClose: () => void; onSaved: (e: ManualIncomeEntry) => void }> = ({
  defaultDepartment = '',
  defaultDivision,
  onClose,
  onSaved
}) => {
  const departments = useDepartmentSides();
  const [department, setDepartment] = useState(defaultDepartment);
  const [division, setDivision] = useState<ExpenseSide | ''>(defaultDivision ?? '');
  const [otherName, setOtherName] = useState('');
  const [clientName, setClientName] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [method, setMethod] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // one id per opened form: a double click or a retry saves the entry once
  const requestId = useRef(newRequestId());
  const sides = department && department !== MANUAL_INCOME_OTHER ? departments?.find(d => d.id === department)?.sides ?? [] : [];
  // a department with one side takes it; another department clears a side it does not have
  useEffect(() => {
    if (sides.length === 1) setDivision(sides[0]);
    else if (division && !sides.includes(division)) setDivision('');
  }, [department, departments]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = manualIncomeSchema.safeParse({
      department,
      otherName: department === MANUAL_INCOME_OTHER ? otherName : null,
      division: department === MANUAL_INCOME_OTHER ? null : division || null,
      clientName,
      paymentMethod: method || undefined,
      date,
      amount: amount === '' ? undefined : Number(amount),
      description,
      reference,
      requestId: requestId.current
    });
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0] ?? '')] ||= i.message;
    if (!department) next.department = 'Choose the department.';
    // the schema's own Other check runs only once every other field is valid: show it together with the rest
    if (department === MANUAL_INCOME_OTHER && otherName.trim().length < 2) next.otherName ||= 'Type the department or income category name.';
    if (sides.length > 1 && !division) next.division = 'Choose Sales or Support.';
    if (!parsed.success || Object.keys(next).length) {
      setFields(next);
      return setError('Please fix the highlighted fields.');
    }
    setFields({});
    setError(null);
    setBusy(true);
    try {
      const saved = await accountsDeskApi.addManualIncome(parsed.data);
      notifyFinanceChanged();
      toast.success(saved.replayed ? 'This income was already saved.' : `Income of ${money(saved.amount)} added to ${saved.isOther ? 'Other' : saved.department}.`);
      onSaved(saved);
    } catch (err) {
      setError(userMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Add Income Manually" onClose={() => !busy && onClose()}>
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
            <FormField label="Sales or Support" htmlFor="mi-side" required error={fields.division}>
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
            <FormField label="Income category name" htmlFor="mi-other" required error={fields.otherName}>
              <input id="mi-other" className={inputClass} maxLength={80} value={otherName} onChange={e => setOtherName(e.target.value)} placeholder="e.g. Consulting, Interest" />
            </FormField>
          )}
        </div>
        <FormField label="Client name" htmlFor="mi-client" required error={fields.clientName}>
          <input id="mi-client" className={inputClass} maxLength={200} value={clientName} onChange={e => setClientName(e.target.value)} autoComplete="off" />
        </FormField>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FormField label="Income amount (₹)" htmlFor="mi-amount" required error={fields.amount}>
            <input id="mi-amount" type="number" min={0.01} step="0.01" inputMode="decimal" className={inputClass} value={amount} onChange={e => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Payment date" htmlFor="mi-date" required error={fields.date}>
            <input id="mi-date" type="date" max={todayIso()} className={inputClass} value={date} onChange={e => setDate(e.target.value)} />
          </FormField>
          <FormField label="Payment method" htmlFor="mi-method" required error={fields.paymentMethod}>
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
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryBtn} disabled={busy}>
            {busy ? 'Saving...' : 'Save income'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export const AddIncomeButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className={primaryBtn} onClick={onClick} data-testid="add-income-manually">
    <Plus className="w-4 h-4" aria-hidden="true" /> Add Income Manually
  </button>
);

/** The manually entered income, newest first, with its total. A wrong entry is removed with a reason (kept in the history). */
export const ManualIncomeList: React.FC<{ refreshKey?: number }> = ({ refreshKey = 0 }) => {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ManualIncomePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ManualIncomeEntry | null>(null);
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
                <li key={m.id} className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.6fr)_minmax(0,1fr)_auto] gap-1 md:gap-4 items-center px-5 py-3" data-testid="manual-income-row">
                  <span className="text-xs text-slate-600">{fmtDay(m.date)}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900 truncate">
                      {m.isOther ? `Other: ${m.otherName}` : m.department}
                      {m.division ? ` – ${SIDE_LABEL[m.division]}` : ''}
                    </span>
                    <span className="block text-[11px] text-slate-500 truncate">{[m.clientName ?? m.source, m.description].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="text-xs text-slate-600 min-w-0">
                    <Badge tone={m.isOther ? 'violet' : 'blue'}>{m.paymentMethod ? methodLabel(m.paymentMethod) : m.source}</Badge>
                    {m.reference && <span className="block mt-0.5 text-[11px] text-slate-500 truncate">Ref {m.reference}</span>}
                  </span>
                  <span className="text-sm font-bold text-emerald-700 md:text-right">{money(m.amount)}</span>
                  <span className="flex md:justify-end">
                    <button type="button" className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700" aria-label={`Remove income entry of ${money(m.amount)}`} onClick={() => setRemoving(m)}>
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
          </>
        )
      )}
      {removing && <VoidDialog entry={removing} onClose={() => setRemoving(null)} onDone={() => (setRemoving(null), load())} />}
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
