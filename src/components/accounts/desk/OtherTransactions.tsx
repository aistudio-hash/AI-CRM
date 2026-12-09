import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '../../feedback/AppFeedback';
import { FileText, History, Pencil, Plus } from 'lucide-react';
import type { OtherKind, OtherTransaction, OtherTransactionsPage } from '../../../../shared/contracts';
import { otherTransactionSchema } from '../../../../shared/validation';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { userMessage } from '../../../lib/feedback/errors';
import { Empty, ErrorBanner, FormField, inputClass, Loading, Modal, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, notifyFinanceChanged, todayIso } from '../finance/FinanceBits';
import { methodLabel, newRequestId, PAYMENT_METHODS, primaryBtn, secondaryBtn, useDebounced } from './deskShared';
import { FinanceDocumentField } from './FinanceDocumentField';
import { stamp, TransactionHistory } from './TransactionHistory';

/**
 * Other (20270422000100): income and expenses that belong to no department, added and edited by the authorised accountant. Each one is a
 * real manual-income entry or expense (no copy), so the Accounts Overview, the department cards and the Super Admin figures count it once;
 * every edit is written to the audit log with the values before and after.
 */

const KIND_LABEL: Record<OtherKind, string> = { INCOME: 'Income', EXPENSE: 'Expense' };
/** Received From (income) / Paid To (expense), 20270423000100 */
const PARTY_LABEL: Record<OtherKind, string> = { INCOME: 'Received from', EXPENSE: 'Paid to' };

/** Opens a short-lived link in a tab opened inside the click (so pop-up blockers allow it). */
async function openDocument(id: string) {
  const win = window.open('', '_blank');
  try {
    const { url } = await accountsDeskApi.documentUrl(id, 'view');
    if (win) {
      win.opener = null;
      win.location.href = url;
    }
  } catch (e) {
    win?.close();
    toast.error(userMessage(e));
  }
}

/** The "+" at the top right of the Other card: Add Income or Add Expense. */
export const OtherAddMenu: React.FC<{ onPick: (kind: OtherKind) => void }> = ({ onPick }) => {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Add an Other transaction"
        data-testid="other-add"
        className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center hover:bg-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
      >
        <Plus className="w-4 h-4" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-1 w-40 rounded-xl border border-slate-200 bg-white shadow-lg z-20 py-1">
          {(['INCOME', 'EXPENSE'] as const).map(k => (
            <button
              key={k}
              type="button"
              role="menuitem"
              data-testid={`other-add-${k.toLowerCase()}`}
              onClick={() => {
                setOpen(false);
                onPick(k);
              }}
              className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
            >
              Add {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/** Add (no `existing`) or edit one Other income / expense, with an optional supporting document. */
export const OtherTransactionForm: React.FC<{ kind: OtherKind; existing?: OtherTransaction; onClose: () => void; onSaved: (t: OtherTransaction) => void }> = ({
  kind: initialKind,
  existing,
  onClose,
  onSaved
}) => {
  const [kind, setKind] = useState<OtherKind>(existing?.kind ?? initialKind);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [date, setDate] = useState(existing?.date ?? todayIso());
  const [category, setCategory] = useState(existing?.category ?? '');
  const [method, setMethod] = useState(existing?.paymentMethod ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [reference, setReference] = useState(existing?.reference ?? '');
  const [party, setParty] = useState(existing?.party ?? '');
  const [doc, setDoc] = useState<{ id: string; name: string } | null>(existing?.document ? { id: existing.document.id, name: existing.document.name } : null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // one id per opened form: a double click or a retry adds the entry once
  const requestId = useRef(newRequestId());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || uploading) return;
    const parsed = otherTransactionSchema.safeParse({
      kind,
      title,
      date,
      amount: amount === '' ? undefined : Number(amount),
      category,
      paymentMethod: method || undefined,
      description,
      reference,
      documentId: doc?.id ?? null,
      requestId: requestId.current,
      party
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? '')] ||= i.message;
      setFields(next);
      return setError('Please fix the highlighted fields.');
    }
    setFields({});
    setError(null);
    setBusy(true);
    try {
      const saved = existing ? await accountsDeskApi.updateOther(existing.kind, existing.id, parsed.data) : await accountsDeskApi.addOther(parsed.data);
      notifyFinanceChanged();
      toast.success(existing ? `${KIND_LABEL[saved.kind]} updated.` : saved.replayed ? 'This entry was already saved.' : `${KIND_LABEL[saved.kind]} of ${money(saved.amount)} added to Other.`);
      onSaved(saved);
    } catch (err) {
      setError(userMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={existing ? `Edit Other ${KIND_LABEL[kind].toLowerCase()}` : `Add Other ${KIND_LABEL[kind].toLowerCase()}`} onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="space-y-4" noValidate data-testid="other-form">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Transaction title" htmlFor="ot-title" required error={fields.title}>
            <input id="ot-title" className={inputClass} maxLength={120} value={title} onChange={e => setTitle(e.target.value)} autoComplete="off" />
          </FormField>
          <FormField label="Type" htmlFor="ot-kind" required error={fields.kind} hint={existing ? 'The type of a saved entry cannot change.' : undefined}>
            <select id="ot-kind" className={inputClass} value={kind} onChange={e => setKind(e.target.value as OtherKind)} disabled={!!existing}>
              <option value="INCOME">Income</option>
              <option value="EXPENSE">Expense</option>
            </select>
          </FormField>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FormField label="Amount (₹)" htmlFor="ot-amount" required error={fields.amount}>
            <input id="ot-amount" type="number" min={0.01} step="0.01" inputMode="decimal" className={inputClass} value={amount} onChange={e => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Date" htmlFor="ot-date" required error={fields.date}>
            <input id="ot-date" type="date" max={todayIso()} className={inputClass} value={date} onChange={e => setDate(e.target.value)} />
          </FormField>
          <FormField label="Payment mode" htmlFor="ot-method" required error={fields.paymentMethod}>
            <select id="ot-method" className={inputClass} value={method} onChange={e => setMethod(e.target.value)}>
              <option value="">Choose</option>
              {PAYMENT_METHODS.map(m => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Category" htmlFor="ot-category" required error={fields.category}>
            <input id="ot-category" className={inputClass} maxLength={80} value={category} onChange={e => setCategory(e.target.value)} placeholder={kind === 'INCOME' ? 'e.g. Interest, Consulting' : 'e.g. Rent, Software'} />
          </FormField>
          <FormField
            label="Reference number (optional)"
            htmlFor="ot-ref"
            error={fields.reference}
            hint={kind === 'INCOME' ? 'A reference already recorded as a payment or invoice is refused, so the same money is never counted twice.' : undefined}
          >
            <input id="ot-ref" className={inputClass} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} />
          </FormField>
        </div>
        <FormField label={`${PARTY_LABEL[kind]} (optional)`} htmlFor="ot-party" error={fields.party} hint={kind === 'INCOME' ? 'Who paid this income.' : 'Who was paid.'}>
          <input id="ot-party" className={inputClass} maxLength={200} value={party} onChange={e => setParty(e.target.value)} autoComplete="off" data-testid="other-party" />
        </FormField>
        <FormField label="Description (optional)" htmlFor="ot-desc" error={fields.description}>
          <textarea id="ot-desc" rows={2} maxLength={500} className={inputClass} value={description} onChange={e => setDescription(e.target.value)} />
        </FormField>
        <FinanceDocumentField id="ot-doc" value={doc} onChange={setDoc} onBusy={setUploading} disabled={busy} testIdPrefix="other" />
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryBtn} disabled={busy || uploading}>
            {busy ? 'Saving...' : existing ? 'Save changes' : `Save ${KIND_LABEL[kind].toLowerCase()}`}
          </button>
        </div>
      </form>
    </Modal>
  );
};

/** View Details: every Other transaction with its totals, the filters, Edit on each one and its change history. */
export const OtherTransactionsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [kind, setKind] = useState<OtherKind | ''>('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<OtherTransactionsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<OtherTransaction | null>(null);
  const [adding, setAdding] = useState<OtherKind | null>(null);
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const term = useDebounced(search.trim());
  const badRange = !!from && !!to && to < from;

  const load = useCallback(() => {
    if (badRange) return;
    accountsDeskApi.otherTransactions({ kind: kind || undefined, search: term || undefined, from: from || undefined, to: to || undefined, page, pageSize: 20 }).then(
      r => {
        setData(r);
        setError(null);
      },
      e => setError(userMessage(e))
    );
  }, [kind, term, from, to, page, badRange]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [kind, term, from, to]);

  // the form is a dialog of its own: this list hides while it is open, so Escape closes one dialog at a time
  if (editing) return <OtherTransactionForm kind={editing.kind} existing={editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), load())} />;
  if (adding) return <OtherTransactionForm kind={adding} onClose={() => setAdding(null)} onSaved={() => (setAdding(null), load())} />;

  const t = data?.totals;
  return (
    <Modal title="Other transactions" onClose={onClose} wide>
      <div className="space-y-4" data-testid="other-details">
        {t && (
          <div className="grid grid-cols-3 gap-2 text-center font-mono" data-testid="other-totals">
            <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-2">
              <span className="block text-[10px] font-bold uppercase text-emerald-700">Income</span>
              <span className="text-sm font-bold text-emerald-800">{money(t.income)}</span>
              <span className="block text-[10px] text-emerald-700">{t.incomeCount} entr{t.incomeCount === 1 ? 'y' : 'ies'}</span>
            </div>
            <div className="rounded-xl bg-rose-50 border border-rose-100 p-2">
              <span className="block text-[10px] font-bold uppercase text-rose-700">Expenses</span>
              <span className="text-sm font-bold text-rose-800">{money(t.expenses)}</span>
              <span className="block text-[10px] text-rose-700">{t.expenseCount} record{t.expenseCount === 1 ? '' : 's'}</span>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2">
              <span className="block text-[10px] font-bold uppercase text-slate-500">Net</span>
              <span className={`text-sm font-bold ${t.net < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{money(t.net)}</span>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
          <label className="text-[11px] font-semibold text-slate-600 sm:col-span-2">
            Search
            <input type="search" className={inputClass} value={search} onChange={e => setSearch(e.target.value)} placeholder="Title, category, reference" />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            Type
            <select className={inputClass} value={kind} onChange={e => setKind(e.target.value as OtherKind | '')} data-testid="other-kind-filter">
              <option value="">All</option>
              <option value="INCOME">Income</option>
              <option value="EXPENSE">Expense</option>
            </select>
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            From
            <input type="date" className={inputClass} value={from} onChange={e => setFrom(e.target.value)} />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            To
            <input type="date" className={inputClass} value={to} onChange={e => setTo(e.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryBtn} onClick={() => setAdding('INCOME')}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add Income
          </button>
          <button type="button" className={secondaryBtn} onClick={() => setAdding('EXPENSE')}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add Expense
          </button>
        </div>
        {badRange && <ErrorBanner message="The end date must be on or after the start date." />}
        {error && <ErrorBanner message={error} onRetry={load} />}
        {!data && !error ? (
          <Loading label="Loading transactions..." />
        ) : data && data.items.length === 0 ? (
          <Empty title="No Other transactions" hint={kind || term || from || to ? 'Nothing matches these filters.' : 'Use Add Income or Add Expense to record one.'} />
        ) : (
          data && (
            <>
              {(kind || term || from || to) && (
                <p className="text-xs text-slate-500" data-testid="other-selection">
                  Shown: income {money(data.selection.income)}, expenses {money(data.selection.expenses)}, net {money(data.selection.net)}
                </p>
              )}
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl" aria-label="Other transactions">
                {data.items.map(x => (
                  <li key={`${x.kind}-${x.id}`} className="p-3 space-y-2" data-testid="other-row">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 break-words">
                          <span className={`inline-block mr-2 px-1.5 py-0.5 rounded text-[10px] font-bold ${x.kind === 'INCOME' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                            {KIND_LABEL[x.kind]}
                          </span>
                          {x.title}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {fmtDay(x.date)} · {x.category ?? '-'} · {x.paymentMethod ? methodLabel(x.paymentMethod) : 'Mode not recorded'}
                          {x.reference ? ` · Ref ${x.reference}` : ''}
                          {x.party ? ` · ${PARTY_LABEL[x.kind]} ${x.party}` : ''}
                          {x.kind === 'EXPENSE' && x.status && x.status !== 'PAID' ? ` · ${x.status.toLowerCase()}` : ''}
                        </p>
                        {x.description && <p className="text-xs text-slate-600 break-words">{x.description}</p>}
                        <p className="text-[10px] text-slate-400">
                          Added by {x.createdBy ?? '-'} on {stamp(x.createdAt)}
                          {x.editCount > 0 ? ` · edited ${x.editCount} time${x.editCount === 1 ? '' : 's'}, last by ${x.updatedBy ?? '-'} on ${stamp(x.updatedAt)}` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className={`font-mono text-sm font-bold ${x.kind === 'INCOME' ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {x.kind === 'INCOME' ? '+' : '-'}
                          {money(x.amount)}
                        </p>
                        <div className="flex flex-wrap justify-end gap-1 mt-1">
                          {x.document && (
                            <button type="button" className={secondaryBtn} onClick={() => void openDocument(x.document!.id)} aria-label={`Open the document ${x.document.name}`}>
                              <FileText className="w-3.5 h-3.5" aria-hidden="true" /> Document
                            </button>
                          )}
                          <button type="button" className={secondaryBtn} onClick={() => setEditing(x)} aria-label={`Edit ${x.title}`} data-testid="other-edit">
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Edit
                          </button>
                          <button
                            type="button"
                            className={secondaryBtn}
                            onClick={() => setHistoryOf(h => (h === x.id ? null : x.id))}
                            aria-expanded={historyOf === x.id}
                            aria-label={`History of ${x.title}`}
                            data-testid="other-history-toggle"
                          >
                            <History className="w-3.5 h-3.5" aria-hidden="true" /> History
                          </button>
                        </div>
                      </div>
                    </div>
                    {historyOf === x.id && <TransactionHistory kind={x.kind} id={x.id} version={x.editCount} />}
                  </li>
                ))}
              </ul>
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </>
          )
        )}
      </div>
    </Modal>
  );
};
