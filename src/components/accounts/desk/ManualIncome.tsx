import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ManualIncomeEntry, ManualIncomePage } from '../../../../shared/contracts';
import { MANUAL_INCOME_OTHER, manualIncomeSchema } from '../../../../shared/validation';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, FormField, inputClass, Loading, Modal, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, notifyFinanceChanged, todayIso, useFinanceRefresh } from '../finance/FinanceBits';
import { useRevenueDepartments } from '../finance/AccountsIncome';
import { toast } from '../../feedback/AppFeedback';
import { userMessage } from '../../../lib/feedback/errors';
import { newRequestId, primaryBtn, secondaryBtn } from './deskShared';

const SOURCES = ['Bank transfer', 'UPI', 'Cash', 'Cheque', 'Card', 'Online gateway', 'Other'];
const PAGE = 10;

/** The "Add Income Manually" form: a department (or Other with its name), amount, date, source, description and reference. */
export const ManualIncomeForm: React.FC<{ defaultDepartment?: string; onClose: () => void; onSaved: (e: ManualIncomeEntry) => void }> = ({ defaultDepartment = '', onClose, onSaved }) => {
  const departments = useRevenueDepartments();
  const [department, setDepartment] = useState(defaultDepartment);
  const [otherName, setOtherName] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [source, setSource] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // one id per opened form: a double click or a retry saves the entry once
  const requestId = useRef(newRequestId());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = manualIncomeSchema.safeParse({
      department,
      otherName: department === MANUAL_INCOME_OTHER ? otherName : null,
      date,
      amount: amount === '' ? undefined : Number(amount),
      source,
      description,
      reference,
      requestId: requestId.current
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? '')] ||= i.message;
      if (!department) next.department = 'Choose the department.';
      setFields(next);
      return setError('Please fix the highlighted fields.');
    }
    setFields({});
    setError(null);
    setBusy(true);
    try {
      const saved = await accountsDeskApi.addManualIncome(parsed.data);
      notifyFinanceChanged();
      toast.success(saved.replayed ? 'This income was already saved.' : 'Income added.');
      onSaved(saved);
    } catch (err) {
      setError(userMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Add Income Manually" onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="space-y-4" noValidate data-testid="manual-income-form">
        <FormField label="Department" htmlFor="mi-dept" required error={fields.department}>
          <select id="mi-dept" className={inputClass} value={department} onChange={e => setDepartment(e.target.value)}>
            <option value="">Choose a department</option>
            {departments.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
            <option value={MANUAL_INCOME_OTHER}>Other</option>
          </select>
        </FormField>
        {department === MANUAL_INCOME_OTHER && (
          <FormField label="Department or income category name" htmlFor="mi-other" required error={fields.otherName}>
            <input id="mi-other" className={inputClass} maxLength={80} value={otherName} onChange={e => setOtherName(e.target.value)} placeholder="e.g. Consulting, Interest, Event sponsorship" />
          </FormField>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Income amount (₹)" htmlFor="mi-amount" required error={fields.amount}>
            <input id="mi-amount" type="number" min={0.01} step="0.01" inputMode="decimal" className={inputClass} value={amount} onChange={e => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Income date" htmlFor="mi-date" required error={fields.date}>
            <input id="mi-date" type="date" max={todayIso()} className={inputClass} value={date} onChange={e => setDate(e.target.value)} />
          </FormField>
        </div>
        <FormField label="Income source" htmlFor="mi-source" required error={fields.source}>
          <input id="mi-source" list="mi-sources" className={inputClass} maxLength={80} value={source} onChange={e => setSource(e.target.value)} placeholder="e.g. Bank transfer" />
          <datalist id="mi-sources">
            {SOURCES.map(s => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </FormField>
        <FormField label="Transaction / reference number (optional)" htmlFor="mi-ref" error={fields.reference} hint="A reference already recorded as a customer payment or invoice is refused, so the same money is never counted twice.">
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
                    <span className="block text-sm font-semibold text-slate-900 truncate">{m.isOther ? `Other: ${m.otherName}` : m.department}</span>
                    <span className="block text-[11px] text-slate-500 truncate">{m.description ?? ''}</span>
                  </span>
                  <span className="text-xs text-slate-600 min-w-0">
                    <Badge tone={m.isOther ? 'violet' : 'blue'}>{m.source}</Badge>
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
