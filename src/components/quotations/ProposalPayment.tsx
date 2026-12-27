import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock3, Download, Loader2, Lock } from 'lucide-react';
import { GST_STATES, inferStateFromAddress } from '../../../shared/gst';
import type { PublicPaymentState } from '../../../shared/contracts';
import { publicProposalApi } from '../../lib/api/proposals';
import { DrawnCheck, fill, reduced } from './ProposalMotion';
import type { Dress } from './proposalPalette';

/**
 * Pay Now and the payment's result on the client's proposal (docs/QUOTATION_PAYMENTS.md). The amount comes from the server; Razorpay's own window
 * takes the money; and only the server, after asking Razorpay, says "paid". Whatever the window reports just makes the page ask again.
 */
interface CheckoutAnswer { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }
type Checkout = new (o: Record<string, unknown>) => { open: () => void; on: (e: string, f: () => void) => void };
const scriptUrl = 'https://checkout.razorpay.com/v1/checkout.js';
const razorpay = () => (window as unknown as { Razorpay?: Checkout }).Razorpay;
let loading: Promise<Checkout> | null = null;
/** Razorpay's script, fetched only when somebody pays. A failed load is tried again on the next press. */
const loadCheckout = () => razorpay() ? Promise.resolve(razorpay()!) : (loading ??= new Promise<Checkout>((resolve, reject) => {
  const s = document.createElement('script');
  s.src = scriptUrl; s.async = true;
  const fail = () => { loading = null; s.remove(); reject(new Error('The payment window could not be loaded. Check your connection and try again.')); };
  s.onload = () => { const R = razorpay(); if (R) resolve(R); else fail(); };
  s.onerror = fail;
  document.head.appendChild(s);
}));

export type Billing = { address: string; stateCode: string; email: string; gstin: string };
export interface PaymentControl {
  state: PublicPaymentState | null; busy: boolean; error: string | null; billing: Billing; setBilling: (b: Partial<Billing>) => void;
  start: () => Promise<void>; download: () => Promise<void>; dock: () => void;
}

export function useProposalPayment(token: string | undefined, version: number, accepted: boolean, color: string, cheer: () => void): PaymentControl {
  const [state, setState] = useState<PublicPaymentState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [billing, set] = useState<Billing>({ address: '', stateCode: '', email: '', gstin: '' });
  const setBilling = useCallback((b: Partial<Billing>) => set(x => ({ ...x, ...b })), []);
  const toCard = useCallback(() => window.setTimeout(() => document.getElementById('answer')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }), 30), []);
  const take = useCallback((s: PublicPaymentState, celebrate: boolean) => {
    setState(s);
    if (celebrate && s.state === 'PAID') { toCard(); cheer(); }
  }, [cheer, toCard]);

  // on opening the page and after accepting; `check` makes the server ask Razorpay, for a client who paid and came back before the webhook did
  useEffect(() => {
    if (!token) return;
    let live = true;
    publicProposalApi.payment(token, accepted).then(s => { if (live) setState(s); }, () => undefined);
    return () => { live = false; };
  }, [token, version, accepted]);
  // on its way at the bank, or paid with the invoice still being made: ask again, less often as time passes, for about five minutes
  const waiting = (state?.state === 'READY' && state.last === 'PENDING') || (state?.state === 'PAID' && !state.invoiceReady);
  const paid = state?.state === 'PAID';
  useEffect(() => {
    if (!token || !waiting) return;
    let n = 0, id = 0, live = true;
    const next = () => { if (n < 24) id = window.setTimeout(ask, n < 6 ? 4000 : 15000); };
    const ask = () => { n += 1; publicProposalApi.payment(token, true).then(s => { if (live) take(s, !paid); }, () => undefined).finally(() => { if (live) next(); }); };
    next();
    return () => { live = false; window.clearTimeout(id); };
  }, [token, waiting, paid, take]);

  const start = async () => {
    if (!token || busy) return;
    setBusy(true); setError(null);
    try {
      const filled = Object.fromEntries(Object.entries(billing).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)) as Record<string, string>;
      const [Razorpay, o] = await Promise.all([loadCheckout(), publicProposalApi.pay(token, { version, billing: filled })]);
      let answered = false;
      const box = new Razorpay({
        key: o.keyId, order_id: o.orderId, amount: o.amountPaise, currency: o.currency, name: 'Amuwa Corporation', description: `Quotation ${o.quotationNo}`,
        image: `${window.location.origin}/amuwa-logo.png`, prefill: { email: filled.email }, theme: { color }, retry: { enabled: true },
        handler: (r: CheckoutAnswer) => {
          answered = true; setBusy(true);
          publicProposalApi.verifyPayment(token, { orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature })
            // no answer from us does not mean no payment: show it as on its way and keep asking
            .then(s => take(s, true), () => setState(s => (s ? { ...s, last: 'PENDING' } : s))).finally(() => setBusy(false));
        },
        modal: { ondismiss: () => { if (!answered) publicProposalApi.paymentClosed(token).then(s => take(s, true), () => undefined).finally(() => setBusy(false)); } }
      });
      box.open();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The payment could not be started. Please try again.');
      setBusy(false); toCard();
    }
  };
  const download = async () => {
    if (!token) return;
    setError(null);
    try { window.location.assign((await publicProposalApi.invoice(token)).url); } catch (e) { setError(e instanceof Error ? e.message : 'The invoice could not be opened. Please try again.'); }
  };
  const dock = () => {
    if (paid) { void download(); return; }
    // details are still missing: take the client to them first
    const need = (state?.needs ?? []).some(n => n !== 'gstin' && !billing[n === 'state' ? 'stateCode' : n].trim());
    if (need || state?.last === 'PENDING') toCard(); else void start();
  };
  return { state, busy, error, billing, setBilling, start, download, dock };
}

const METHOD: Record<string, string> = { UPI: 'UPI', CARD: 'Card', BANK_TRANSFER: 'Net banking', OTHER: 'Online' };

export const ProposalPayment: React.FC<{ pay: PaymentControl; theme: Dress; card: React.CSSProperties; cardCls: string; field: string; fieldStyle: React.CSSProperties; button: string; money: (n: number) => string }> =
({ pay, theme: t, card, cardCls, field, fieldStyle, button, money }) => {
  const s = pay.state!;
  const head = useRef<HTMLParagraphElement>(null);
  const label = 'block text-sm font-semibold';
  const isPaid = s.state === 'PAID';
  useEffect(() => { if (isPaid) head.current?.focus({ preventScroll: true }); }, [isPaid]);

  if (isPaid) {
    return (
      <div className={`${cardCls} pp-accepted p-5 text-center`} style={card} data-testid="payment-success">
        <DrawnCheck color={t.primary} />
        <p ref={head} tabIndex={-1} className="mt-2 text-[17px] font-semibold outline-none" style={{ color: t.primary }}>Payment successful</p>
        <p className="text-[30px] font-semibold leading-tight tabular-nums" style={{ color: t.primary }} data-testid="paid-amount">{money(s.amount ?? 0)}</p>
        {s.test && <p className="mx-auto mt-1 w-fit rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: `${t.primary}14`, color: t.primary }}>Test payment, no real money</p>}
        <dl className="mx-auto mt-3 max-w-sm space-y-1.5 border-t pt-3 text-left text-sm" style={{ borderColor: `${t.muted}33` }}>
          <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Transaction</dt><dd className="break-all text-right font-semibold">{s.reference}</dd></div>
          {s.paidAt && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Paid on</dt><dd className="text-right font-semibold">{new Date(s.paidAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</dd></div>}
          {s.method && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Method</dt><dd className="font-semibold">{METHOD[s.method] ?? s.method}</dd></div>}
          {s.invoiceNumber && <div className="flex justify-between gap-3"><dt style={{ color: t.muted }}>Invoice</dt><dd className="font-semibold">{s.invoiceNumber}</dd></div>}
        </dl>
        <button type="button" onClick={() => void pay.download()} disabled={!s.invoiceReady} className={`${button} pp-fill mt-4 w-full max-w-sm`} style={fill(t)}>
          {s.invoiceReady ? <><Download className="h-[18px] w-[18px]" aria-hidden="true" /> Download Invoice</> : <><Loader2 className="h-[18px] w-[18px] animate-spin motion-reduce:animate-none" aria-hidden="true" /> Preparing your invoice</>}
        </button>
        {pay.error && <p role="alert" className="mt-2 text-sm text-rose-700">{pay.error}</p>}
      </div>
    );
  }

  const needs = s.needs ?? [];
  const pending = s.last === 'PENDING';
  const rounded = s.payable !== undefined && s.amount !== undefined && s.payable !== s.amount;
  return (
    <form className={`${cardCls} space-y-3 p-4 sm:p-5`} style={card} data-testid="payment-card" onSubmit={e => { e.preventDefault(); void pay.start(); }}>
      <div>
        <p className="text-sm" style={{ color: t.muted }}>Amount to pay</p>
        <p className="text-[30px] font-semibold leading-tight tabular-nums" style={{ color: t.primary }} data-testid="pay-amount">{money(s.amount ?? 0)}</p>
        {rounded && <p className="text-xs" style={{ color: t.muted }}>Rounded to whole rupees from {money(s.payable!)}</p>}
      </div>
      {pending ? (
        <p role="status" className="flex items-start gap-2 rounded-xl p-3 text-sm font-medium" style={{ background: `${t.primary}0d` }}>
          <Clock3 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> Your payment is being confirmed by the bank. This page updates by itself; please do not pay again.
        </p>
      ) : <>
        {needs.some(n => n !== 'gstin') && <p className="text-sm font-semibold">For your invoice</p>}
        {needs.includes('address') && <label className={label} style={{ color: t.muted }}>Business address
          <textarea className={`${field} min-h-[64px]`} style={fieldStyle} required minLength={8} maxLength={500} autoComplete="street-address" value={pay.billing.address}
            onChange={e => { const st = needs.includes('state') ? inferStateFromAddress(e.target.value) : null; pay.setBilling({ address: e.target.value, ...(st ? { stateCode: st.code } : {}) }); }} /></label>}
        {needs.includes('state') && <label className={label} style={{ color: t.muted }}>State
          <select className={field} style={fieldStyle} required value={pay.billing.stateCode} onChange={e => pay.setBilling({ stateCode: e.target.value })}>
            <option value="">Choose your state</option>{GST_STATES.map(x => <option key={x.code} value={x.code}>{x.name}</option>)}
          </select></label>}
        {needs.includes('email') && <label className={label} style={{ color: t.muted }}>E-mail for the invoice
          <input className={field} style={fieldStyle} type="email" required maxLength={254} autoComplete="email" value={pay.billing.email} onChange={e => pay.setBilling({ email: e.target.value })} /></label>}
        {needs.includes('gstin') && <label className={label} style={{ color: t.muted }}>GSTIN (optional)
          <input className={`${field} uppercase`} style={fieldStyle} maxLength={15} autoComplete="off" value={pay.billing.gstin} onChange={e => pay.setBilling({ gstin: e.target.value.toUpperCase() })} /></label>}
        {s.last === 'FAILED' && !pay.error && <p role="alert" className="text-sm text-rose-700">The last payment did not go through{s.lastError ? `: ${s.lastError.replace(/\.$/, '')}` : ''}. You can try again.</p>}
        {s.last === 'CANCELLED' && !pay.error && <p role="status" className="text-sm" style={{ color: t.muted }}>Payment not completed. Pay whenever you are ready; this link keeps working.</p>}
        {pay.error && <p role="alert" className="text-sm text-rose-700">{pay.error}</p>}
        <button type="submit" disabled={pay.busy} className={`${button} pp-fill w-full`} style={fill(t)}>
          {pay.busy ? <><Loader2 className="h-[18px] w-[18px] animate-spin motion-reduce:animate-none" aria-hidden="true" /> Opening secure payment</> : <><Lock className="h-[18px] w-[18px]" aria-hidden="true" /> Pay Now</>}
        </button>
        <p className="text-center text-xs" style={{ color: t.muted }}>Secure payment by Razorpay</p>
      </>}
    </form>
  );
};
