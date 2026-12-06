import React, { useEffect, useMemo, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import type { LedgerPayment, PaymentInvoiceBilling, PaymentInvoiceOutcome } from '../../../shared/contracts';
import { GST_STATES, inferStateFromAddress, isValidGstinFormat, normalizeGstin } from '../../../shared/gst';
import { errorMessage } from '../../lib/api/client';
import { generatedInvoicesApi, pipelineApi } from '../../lib/api/endpoints';
import { btn, Dialog, ErrorBanner, Field, inputCls, Spinner } from '../team-member/pipeline/shared';
import { fmtDate, rupees } from '../payments/PaymentBits';

/**
 * "Create Invoice" (SALES-011): an invoice is made only from payments that were recorded and verified. Accounts ticks one payment, or several when
 * the customer paid in parts but wants ONE invoice; the invoice is worth exactly what was received. Billing details the customer record lacks
 * (address, state) are asked once, here. The database checks everything again (verified, same customer, not already invoiced, the cap).
 */
export const PaymentsInvoiceDialog: React.FC<{
  customerId: string;
  customerLabel: string;
  onClose: () => void;
  onDone: (outcome: PaymentInvoiceOutcome) => void;
}> = ({ customerId, customerLabel, onClose, onDone }) => {
  const [payments, setPayments] = useState<LedgerPayment[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [billing, setBilling] = useState<PaymentInvoiceBilling | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [address, setAddress] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [gstin, setGstin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    pipelineApi
      .paymentOverview(customerId)
      .then(o => live && setPayments(o.payments.filter(p => p.status === 'VERIFIED' && !p.invoice)))
      .catch(e => live && (setError(errorMessage(e)), setPayments([])));
    return () => {
      live = false;
    };
  }, [customerId]);

  const total = useMemo(() => (payments ?? []).filter(p => picked.has(p.id)).reduce((n, p) => n + p.amount, 0), [payments, picked]);
  const toggle = (id: string) => {
    setBilling(null);
    setPicked(s => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  const missing = billing?.missing ?? [];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (picked.size === 0) return setError('Select the payment (or payments) this invoice is for.');
    setBusy(true);
    setError(null);
    try {
      const ids = [...picked];
      // the billing details the customer record lacks are asked for once (the first time); the same dialog then sends them with the click
      let b = billing;
      if (!b) {
        b = await generatedInvoicesApi.paymentInvoiceBilling(ids[0]);
        setBilling(b);
        setBusinessName(b.customer.businessName || b.customer.name || '');
        setAddress(b.customer.address || '');
        setStateCode(b.customer.stateCode || '');
        setGstin(b.customer.gstin || '');
        if (b.missing.length > 0) {
          setBusy(false);
          return;
        }
      }
      if (b.missing.length > 0) {
        if (!address.trim()) throw new Error('Enter the business address.');
        if (!stateCode) throw new Error("Choose the customer's state.");
        if (gstin.trim() && !isValidGstinFormat(gstin)) throw new Error("The GSTIN is not valid. Check it against the customer's GST certificate.");
      }
      const customer = b.missing.length > 0
        ? { businessName: businessName.trim() || undefined, address: address.trim(), stateCode, gstin: gstin.trim() ? normalizeGstin(gstin) : undefined }
        : undefined;
      onDone(await generatedInvoicesApi.invoiceForPayments(ids, customer ? { customer } : {}));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Create invoice"
      description={`${customerLabel}: an invoice is made for payments that were recorded and verified. Select one payment, or several to put them on a single invoice.`}
      onClose={() => !busy && onClose()}
    >
      <form onSubmit={submit} className="space-y-3" noValidate aria-label="Create invoice from payments">
        {payments === null ? (
          <Spinner label="Loading the payments…" />
        ) : payments.length === 0 ? (
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2" data-testid="no-invoiceable-payments">
            There is no verified payment without an invoice. Record the payment and verify it first: an invoice can only be created for a payment that is recorded.
          </p>
        ) : (
          <fieldset className="space-y-1.5">
            <legend className="text-xs font-semibold text-slate-700 mb-1">Payments to invoice</legend>
            {payments.map(p => (
              <label key={p.id} className="flex items-start gap-2.5 rounded-xl border border-slate-200 px-3 py-2 cursor-pointer hover:bg-slate-50 has-[:checked]:border-indigo-300 has-[:checked]:bg-indigo-50/40">
                <input type="checkbox" className="mt-0.5 w-4 h-4 accent-indigo-600" checked={picked.has(p.id)} onChange={() => toggle(p.id)} disabled={busy} />
                <span className="text-xs text-slate-700">
                  <span className="font-bold text-slate-900">{rupees(p.amount)}</span> · {p.type === 'FULL' ? 'Full payment' : 'Part payment'} · {p.method ? p.method.replace('_', ' ') : 'method not noted'} · {fmtDate(p.paidAt)}
                  {p.reference ? <span className="block text-[11px] text-slate-500">Ref {p.reference}</span> : null}
                </span>
              </label>
            ))}
          </fieldset>
        )}

        {picked.size > 0 && (
          <p className="text-xs text-slate-700 bg-indigo-50 border border-indigo-100 rounded-xl px-3 py-2" role="status">
            One invoice of <strong>{rupees(total)}</strong> for {picked.size} payment{picked.size === 1 ? '' : 's'}, GST included as chosen for the order.
          </p>
        )}

        {missing.length > 0 && (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs text-amber-900">The customer record has no billing {missing.join(' and ')}. Enter it once: it goes on this invoice and the customer&apos;s next invoices use it. The customer record itself is not changed.</p>
            <Field label="Business name" htmlFor="pi-name">
              <input id="pi-name" className={inputCls} value={businessName} maxLength={200} onChange={e => setBusinessName(e.target.value)} />
            </Field>
            <Field label="Business address" required htmlFor="pi-address">
              <textarea
                id="pi-address"
                rows={3}
                className={inputCls}
                value={address}
                maxLength={500}
                onChange={e => setAddress(e.target.value)}
                onBlur={() => {
                  if (!stateCode) {
                    const st = inferStateFromAddress(address);
                    if (st) setStateCode(st.code);
                  }
                }}
                placeholder="Shop, street, city, PIN code"
              />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="State (decides CGST + SGST or IGST)" required htmlFor="pi-state">
                <select id="pi-state" className={inputCls} value={stateCode} onChange={e => setStateCode(e.target.value)}>
                  <option value="">Choose the state</option>
                  {GST_STATES.map(st => (
                    <option key={st.code} value={st.code}>{st.name} ({st.code})</option>
                  ))}
                </select>
              </Field>
              <Field label="GSTIN (if the customer has one)" htmlFor="pi-gstin">
                <input id="pi-gstin" className={inputCls} value={gstin} maxLength={20} onChange={e => setGstin(e.target.value.toUpperCase())} />
              </Field>
            </div>
          </div>
        )}

        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className={btn.primary} disabled={busy || picked.size === 0}>
            <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" /> {busy ? 'Making the invoice…' : missing.length > 0 ? 'Make the invoice' : 'Create invoice'}
          </button>
        </div>
      </form>
    </Dialog>
  );
};
