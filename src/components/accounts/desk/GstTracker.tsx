import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { GstHistory, GstInvoiceRow, GstListPage, GstStatus } from '../../../../shared/contracts';
import { gstPaymentSchema } from '../../../../shared/validation';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { Empty, ErrorBanner, FormField, inputClass, Loading, Modal, PageHeader, Pager } from '../../support-member/SupportParts';
import { fmtDay, money, notifyFinanceChanged, todayIso, useFinanceRefresh } from '../finance/FinanceBits';
import { promptInput, toast } from '../../feedback/AppFeedback';
import { userMessage } from '../../../lib/feedback/errors';
import { newRequestId, primaryBtn, secondaryBtn, useDebounced } from './deskShared';

const PAGE = 15;
export const GST_STATUS: Record<GstStatus, { label: string; tone: 'green' | 'amber' | 'red' }> = {
  PAID: { label: 'Paid', tone: 'green' },
  PARTIAL: { label: 'Partially Paid', tone: 'amber' },
  PENDING: { label: 'Pending', tone: 'red' }
};

const RecordForm: React.FC<{ row: GstInvoiceRow; onClose: () => void; onSaved: () => void }> = ({ row, onClose, onSaved }) => {
  const [amount, setAmount] = useState(String(row.gstRemaining));
  const [paidOn, setPaidOn] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const requestId = useRef(newRequestId());
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const parsed = gstPaymentSchema.safeParse({ amount: amount === '' ? undefined : Number(amount), paidOn, reference, note, requestId: requestId.current });
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0] ?? '')] ||= i.message;
    if (parsed.success && Math.round(parsed.data.amount * 100) > Math.round(row.gstRemaining * 100)) next.amount = `At most ${money(row.gstRemaining)} is still due.`;
    if (!parsed.success || Object.keys(next).length) {
      setFields(next);
      return setError('Please fix the highlighted fields.');
    }
    setFields({});
    setError(null);
    setBusy(true);
    try {
      await accountsDeskApi.recordGstPayment(row.invoiceId, parsed.data);
      notifyFinanceChanged();
      toast.success('GST payment recorded.');
      onSaved();
    } catch (err) {
      setError(userMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Record GST payment · ${row.invoiceNumber}`} onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="space-y-4" noValidate data-testid="gst-payment-form">
        <p className="text-sm text-slate-600">
          {row.customerName}: GST {money(row.gstAmount)}, paid {money(row.gstPaid)}, <strong>{money(row.gstRemaining)} still due</strong>.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="GST amount received (₹)" htmlFor="gst-amount" required error={fields.amount}>
            <input id="gst-amount" type="number" min={0.01} step="0.01" max={row.gstRemaining} inputMode="decimal" className={inputClass} value={amount} onChange={e => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Payment date" htmlFor="gst-date" required error={fields.paidOn}>
            <input id="gst-date" type="date" max={todayIso()} className={inputClass} value={paidOn} onChange={e => setPaidOn(e.target.value)} />
          </FormField>
        </div>
        <FormField label="Payment reference (optional)" htmlFor="gst-ref" error={fields.reference}>
          <input id="gst-ref" className={inputClass} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} />
        </FormField>
        <FormField label="Note (optional)" htmlFor="gst-note" error={fields.note}>
          <textarea id="gst-note" rows={2} maxLength={500} className={inputClass} value={note} onChange={e => setNote(e.target.value)} />
        </FormField>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryBtn} disabled={busy}>
            {busy ? 'Saving...' : 'Record payment'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

const HistoryDialog: React.FC<{ invoiceId: string; onClose: () => void; onChanged: () => void }> = ({ invoiceId, onClose, onChanged }) => {
  const [data, setData] = useState<GstHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    accountsDeskApi.gstHistory(invoiceId).then(setData, e => setError(userMessage(e)));
  }, [invoiceId]);
  useEffect(load, [load]);
  const remove = async (id: string) => {
    const reason = await promptInput({ title: 'Remove this GST payment?', label: 'Why (it stays in the history)', required: true, multiline: true, confirmLabel: 'Remove' });
    if (!reason || reason.trim().length < 3) return;
    setBusy(id);
    try {
      await accountsDeskApi.voidGstPayment(id, reason.trim());
      toast.success('GST payment removed.');
      notifyFinanceChanged();
      onChanged();
      load();
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal title="GST payment history" onClose={onClose} wide>
      {error && <ErrorBanner message={error} />}
      {!data && !error ? (
        <Loading />
      ) : (
        data && (
          <div className="space-y-4" data-testid="gst-history">
            <div className="text-sm text-slate-700">
              <strong>{data.invoice.invoiceNumber}</strong> · {fmtDay(data.invoice.invoiceDate)} · {data.invoice.customerName}
              <div className="text-xs text-slate-500 mt-1">
                Invoice {money(data.invoice.invoiceAmount)} · GST {money(data.invoice.gstAmount)} · paid {money(data.invoice.gstPaid)} · remaining {money(data.invoice.gstRemaining)}{' '}
                <Badge tone={GST_STATUS[data.invoice.status].tone}>{GST_STATUS[data.invoice.status].label}</Badge>
              </div>
            </div>
            {data.payments.length === 0 ? (
              <p className="text-sm text-slate-500" role="status">No GST payment has been recorded for this invoice.</p>
            ) : (
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {data.payments.map((p, i) => (
                  <li key={p.id ?? `inv-${i}`} className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm ${p.status === 'VOID' ? 'opacity-60' : ''}`}>
                    <span>
                      <strong className={p.status === 'VOID' ? 'line-through' : ''}>{money(p.amount)}</strong> on {fmtDay(p.paidOn)}
                      {p.reference ? ` · Ref ${p.reference}` : ''}
                      <span className="block text-[11px] text-slate-500">
                        {p.source === 'INVOICE_PAYMENT' ? 'Invoice payment confirmed (GST included)' : `${p.recordedBy ?? ''}${p.note ? ` · ${p.note}` : ''}`}
                        {p.status === 'VOID' ? ` · removed: ${p.voidReason ?? ''}` : ''}
                      </span>
                    </span>
                    {p.source === 'GST_PAYMENT' && p.status === 'ACTIVE' && p.id && (
                      <button type="button" className={secondaryBtn} disabled={busy === p.id} onClick={() => void remove(p.id as string)}>
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      )}
    </Modal>
  );
};

/** GST (authorised accountant): every invoice with GST, whether the client has paid it, what remains, and the payment history. */
export const GstTracker: React.FC = () => {
  const [status, setStatus] = useState<'' | GstStatus>('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<GstListPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState<GstInvoiceRow | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const term = useDebounced(search.trim());
  const seq = useRef(0);

  const load = useCallback(() => {
    const n = ++seq.current;
    accountsDeskApi.gst({ status: status || undefined, search: term || undefined, from: from || undefined, to: to || undefined, page, pageSize: PAGE }).then(
      r => {
        if (n !== seq.current) return;
        setData(r);
        setError(null);
      },
      e => n === seq.current && setError(userMessage(e))
    );
  }, [status, term, from, to, page]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [status, term, from, to]);
  useFinanceRefresh(load);

  return (
    <div className="space-y-5" data-testid="gst-tracker">
      <PageHeader title="GST" subtitle="Whether each client has paid the GST on their invoice. GST is paid only when a payment is recorded: generating an invoice never marks it as paid." />
      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4">
            <div className="text-[11px] font-bold uppercase text-slate-500">GST on invoices</div>
            <div className="text-xl font-extrabold text-slate-900">{money(data.gstTotal)}</div>
          </div>
          <div className="bg-white rounded-2xl border border-emerald-100 p-4">
            <div className="text-[11px] font-bold uppercase text-slate-500">GST paid</div>
            <div className="text-xl font-extrabold text-emerald-700" data-testid="gst-paid-total">{money(data.gstPaid)}</div>
          </div>
          <div className="bg-white rounded-2xl border border-rose-100 p-4">
            <div className="text-[11px] font-bold uppercase text-slate-500">GST still due</div>
            <div className="text-xl font-extrabold text-rose-700" data-testid="gst-remaining-total">{money(data.gstRemaining)}</div>
          </div>
        </div>
      )}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="relative md:col-span-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input type="search" aria-label="Search client or invoice number" placeholder="Client or invoice number..." className={`${inputClass} pl-9`} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select aria-label="Filter by GST status" className={inputClass} value={status} onChange={e => setStatus(e.target.value as '' | GstStatus)}>
          <option value="">All statuses</option>
          {(Object.keys(GST_STATUS) as GstStatus[]).map(s => (
            <option key={s} value={s}>
              {GST_STATUS[s].label}
              {data ? ` (${data.counts[s]})` : ''}
            </option>
          ))}
        </select>
        <input type="date" aria-label="Invoice date from" className={inputClass} value={from} onChange={e => setFrom(e.target.value)} />
        <input type="date" aria-label="Invoice date to" className={inputClass} value={to} onChange={e => setTo(e.target.value)} />
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error ? (
        <Loading label="Loading GST invoices..." />
      ) : data && data.items.length === 0 ? (
        <Empty title="No GST invoices" hint={term || status || from || to ? 'Nothing matches these filters.' : 'Invoices with GST appear here as soon as Accounts issues them.'} />
      ) : (
        data && (
          <div className="relative bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
            <table className="w-full text-sm min-w-[56rem]" aria-label="GST by invoice">
              <thead className="bg-slate-50/70 text-[11px] text-slate-500">
                <tr>
                  <th scope="col" className="text-left font-medium px-5 py-2.5">Client</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Invoice</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Invoice amount</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">GST</th>
                  <th scope="col" className="text-right font-medium px-3 py-2.5">Remaining</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Status</th>
                  <th scope="col" className="text-left font-medium px-3 py-2.5">Last payment</th>
                  <th scope="col" className="px-5 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map(r => (
                  <tr key={r.invoiceId} data-testid="gst-row">
                    <td className="px-5 py-3">
                      <span className="block font-semibold text-slate-900">{r.customerName}</span>
                      {r.businessName && <span className="block text-[11px] text-slate-500">{r.businessName}</span>}
                    </td>
                    <td className="px-3 py-3">
                      <span className="block font-mono text-xs text-slate-800">{r.invoiceNumber}</span>
                      <span className="block text-[11px] text-slate-500">{fmtDay(r.invoiceDate)}</span>
                    </td>
                    <td className="text-right px-3 py-3">{money(r.invoiceAmount)}</td>
                    <td className="text-right px-3 py-3">{money(r.gstAmount)}</td>
                    <td className="text-right px-3 py-3 font-semibold text-rose-700">{money(r.gstRemaining)}</td>
                    <td className="px-3 py-3">
                      <Badge tone={GST_STATUS[r.status].tone}>{GST_STATUS[r.status].label}</Badge>
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600">
                      {r.lastPaidOn ? fmtDay(r.lastPaidOn) : '-'}
                      {r.lastReference && <span className="block text-[11px] text-slate-500">Ref {r.lastReference}</span>}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap space-x-2">
                      {r.status !== 'PAID' && (
                        <button type="button" className={secondaryBtn} onClick={() => setRecording(r)} aria-label={`Record GST payment for ${r.invoiceNumber}`}>
                          Record payment
                        </button>
                      )}
                      <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => setHistory(r.invoiceId)} aria-label={`GST payment history of ${r.invoiceNumber}`}>
                        History
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} pageSize={PAGE} total={data.total} onPage={setPage} />
          </div>
        )
      )}
      {recording && <RecordForm row={recording} onClose={() => setRecording(null)} onSaved={() => (setRecording(null), load())} />}
      {history && <HistoryDialog invoiceId={history} onClose={() => setHistory(null)} onChanged={load} />}
    </div>
  );
};
