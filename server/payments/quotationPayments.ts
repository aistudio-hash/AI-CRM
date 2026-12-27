import type { SupabaseClient } from '@supabase/supabase-js';
import type { Invoice, InvoiceWhatsAppDispatch, InvoiceWhatsAppSettings, PublicPaymentCheckout, PublicPaymentState } from '../../shared/contracts.js';
import { paymentStartSchema, paymentVerifySchema, proposalTokenSchema } from '../../shared/validation.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { AppError, fromDatabaseError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { ClaimedStage, GeneratedInvoiceRepository } from '../repositories/GeneratedInvoiceRepository.js';
import { StorageRepository } from '../repositories/StorageRepository.js';
import { GeneratedInvoiceService } from '../services/GeneratedInvoiceService.js';
import { RazorpayClient, RazorpayError, checkoutSignatureOk, razorpaySetup, webhookSignatureOk, type RazorpayConfig, type RzpPayment } from './razorpay.js';

/**
 * The client pays an accepted quotation on /proposal/<token> (docs/QUOTATION_PAYMENTS.md). The database decides the amount and books the money;
 * this file talks to Razorpay. A payment counts only after Razorpay itself says CAPTURED: in a webhook signed with our secret, or in the answer to
 * our own question. What the browser reports only makes the server ask.
 */
type Source = 'CHECKOUT' | 'WEBHOOK' | 'CHECK';
interface Settled { matched: boolean; paid?: boolean; booked?: boolean; invoiceId?: string | null; mismatch?: boolean }
interface OrderRow { paymentId: string; orderId: string | null; amount: number; mode: 'TEST' | 'LIVE'; status: 'OPEN' | 'PAID'; invoiceId: string | null }

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getServiceClient().rpc(fn, args);
  if (error) throw fromDatabaseError(error);
  return data as T;
}
const missingFunction = (e: unknown) => e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE';
const unavailable = () => new AppError('CONFLICT', 'Online payment is not available for this quotation yet. Your Business Associate will share the payment details.');
function config(): RazorpayConfig {
  const { config: cfg } = razorpaySetup();
  if (!cfg || !hasServiceClient()) throw unavailable();
  return cfg;
}

/** Records one payment of Razorpay's as it stands. An authorised payment is captured first (the order asks for that; this covers a delay). */
async function settle(client: RazorpayClient, p: RzpPayment, source: Source): Promise<Settled> {
  let pay = p;
  if (!pay.order_id) return { matched: false };
  if (pay.status === 'authorized') {
    // only our own orders are captured: never a payment of something else on the same Razorpay account
    const seen = await rpc<Settled>('quotation_payment_attempt', { p_order: pay.order_id, p_payment: pay.id, p_kind: 'PENDING', p_detail: 'Authorised, waiting for the capture.', p_source: source });
    if (!seen.matched) return seen;
    try { pay = { ...pay, ...(await client.capture(pay)) }; } catch (e) {
      if (!(e instanceof RazorpayError)) throw e;
      pay = await client.payment(pay.id);   // captured meanwhile, or refused: its real state decides
    }
  }
  if (pay.status === 'captured') {
    return rpc<Settled>('quotation_payment_captured', {
      p_order: pay.order_id, p_payment: pay.id, p_paise: pay.amount, p_currency: pay.currency, p_method: pay.method ?? null,
      p_paid_at: new Date((pay.created_at ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(), p_source: source
    });
  }
  if (pay.status === 'failed' || pay.status === 'created') {
    await rpc('quotation_payment_attempt', { p_order: pay.order_id, p_payment: pay.id, p_kind: pay.status === 'failed' ? 'FAILED' : 'PENDING', p_detail: pay.error_description ?? null, p_source: source });
  }
  return { matched: true, paid: false };
}

/** Asks Razorpay about every payment of an order: the captured one if there is one, else the latest. */
async function checkOrder(client: RazorpayClient, orderId: string, source: Source): Promise<Settled | null> {
  const all = await client.orderPayments(orderId);
  const best = all.find(p => p.status === 'captured') ?? all.find(p => p.status === 'authorized') ?? [...all].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  return best ? settle(client, { ...best, order_id: orderId }, source) : null;
}

// ---- the paid invoice: the existing invoice service, its database steps run as the Accounts member of the settings --------------------------
class PaymentInvoiceRepository {
  private step<T>(id: string, step: string, p: Record<string, unknown> = {}): Promise<T> { return rpc<T>('quotation_payment_invoice_step', { p_invoice: id, p_step: step, p }); }
  claim(id: string) { return this.step<ClaimedStage>(id, 'claim'); }
  release(id: string) { return this.step<void>(id, 'release'); }
  detail(id: string) { return this.step<Invoice>(id, 'detail'); }
  recordPdf(id: string, _s: string, f: Record<string, unknown>) { return this.step<Invoice>(id, 'pdf', f); }
  recordEmail(id: string, _s: string, r: Record<string, unknown>) { return this.step<Invoice>(id, 'email', r); }
  recordFailure(id: string, _s: string, step: string, error: string) { return this.step<Invoice>(id, 'failure', { step, error }); }
  whatsappSettings() { return this.step<InvoiceWhatsAppSettings>(this.id, 'whatsapp_settings'); }
  whatsappRequest(id: string) { return this.step<{ requested: boolean; reason?: string; dispatch?: InvoiceWhatsAppDispatch }>(id, 'whatsapp_request'); }
  whatsappHistory(id: string) { return this.step<InvoiceWhatsAppDispatch[]>(id, 'whatsapp_history'); }
  constructor(private readonly id: string) {}
}
/** PDF, e-mail and WhatsApp of the paid invoice. Safe to call again: each step that is done is left alone. Never throws. */
export async function deliverPaymentInvoice(invoiceId: string): Promise<void> {
  try {
    const service = new GeneratedInvoiceService(new PaymentInvoiceRepository(invoiceId) as unknown as GeneratedInvoiceRepository, new StorageRepository());
    await service.runStage(invoiceId, 'PAID');
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'online payment: the invoice could not be delivered; it is tried again', invoice: invoiceId, error: (e as Error)?.message }));
  }
}

// ---- the client's page ---------------------------------------------------------------------------------------------------------------------
/** `check`: the client came back or waits; ask Razorpay once before answering (a webhook can be late or lost). */
export async function paymentState(token: string, check: boolean): Promise<{ state: PublicPaymentState; deliver?: string }> {
  const t = parse(proposalTokenSchema, token);
  let state: PublicPaymentState;
  try { state = await rpc<PublicPaymentState>('quotation_payment_state', { p_token: t }); } catch (e) {
    if (missingFunction(e)) return { state: { state: 'UNAVAILABLE' } };   // before the migration: the page works as before
    throw e;
  }
  if (state.state !== 'READY') return { state };
  const { config: cfg } = razorpaySetup();
  if (!cfg) return { state: { state: 'UNAVAILABLE' } };
  if (!check) return { state };
  const row = await rpc<OrderRow | null>('quotation_payment_order', { p_token: t });
  if (!row?.orderId || row.status !== 'OPEN' || row.mode !== cfg.mode) return { state };
  const done = await checkOrder(new RazorpayClient(cfg), row.orderId, 'CHECK').catch(() => null);
  return done ? { state: await rpc<PublicPaymentState>('quotation_payment_state', { p_token: t }), deliver: done.invoiceId ?? undefined } : { state };
}

export async function startPayment(token: string, body: unknown): Promise<PublicPaymentCheckout> {
  const t = parse(proposalTokenSchema, token);
  const b = parse(paymentStartSchema, body);
  const cfg = config();
  const s = await rpc<{ blocked: boolean; reason?: string; paymentId: string; orderId: string | null; amount: number; quotationNo: string; business: string }>(
    'quotation_payment_start', { p_token: t, p_version: b.version, p_billing: b.billing ?? {}, p_mode: cfg.mode });
  if (s.blocked) {
    await rpc('quotation_payment_blocked', { p_payment: s.paymentId, p_reason: s.reason ?? 'Unknown reason.' }).catch(() => undefined);
    throw new AppError('CONFLICT', 'This quotation cannot be paid online right now. Our accounts team has been told and will contact you; nothing was charged.');
  }
  let orderId = s.orderId;
  const amountPaise = Math.round(Number(s.amount) * 100);
  if (!orderId) {
    let order;
    try { order = await new RazorpayClient(cfg).createOrder({ amountPaise, receipt: s.paymentId, quotationNo: s.quotationNo }); } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'razorpay order failed', status: e instanceof RazorpayError ? e.status : null, error: (e as Error)?.message }));
      throw new AppError('SERVICE_UNAVAILABLE', 'The payment service did not answer. Please try again in a minute; nothing was charged.');
    }
    if (order.amount !== amountPaise || order.currency !== 'INR') throw new AppError('SERVICE_UNAVAILABLE', 'The payment could not be prepared. Please try again; nothing was charged.');
    orderId = await rpc<string>('quotation_payment_attach', { p_payment: s.paymentId, p_order: order.id });
    if (!orderId) throw new AppError('CONFLICT', 'This quotation was updated or paid meanwhile. Reload the page.');
  }
  return { keyId: cfg.keyId, orderId, amountPaise, currency: 'INR', quotationNo: s.quotationNo, business: s.business, test: cfg.mode === 'TEST' };
}

/** Checkout reported a payment: its signature is checked, then Razorpay is asked for the payment itself. */
export async function verifyPayment(token: string, body: unknown): Promise<{ state: PublicPaymentState; deliver?: string }> {
  const t = parse(proposalTokenSchema, token);
  const b = parse(paymentVerifySchema, body);
  const cfg = config();
  const row = await rpc<OrderRow | null>('quotation_payment_order', { p_token: t });
  if (!row || row.orderId !== b.orderId || !checkoutSignatureOk(b.orderId, b.paymentId, b.signature, cfg)) throw new AppError('VALIDATION_ERROR', 'This payment could not be verified. If money left your account, it is checked automatically within a few minutes.');
  const client = new RazorpayClient(cfg);
  let done: Settled | null = null;
  try {
    const pay = await client.payment(b.paymentId);
    if (pay.order_id !== b.orderId) throw new AppError('VALIDATION_ERROR', 'This payment belongs to another order.');
    done = await settle(client, pay, 'CHECKOUT');
  } catch (e) {
    if (e instanceof AppError) throw e;
    // Razorpay did not answer: the webhook or the next check settles it; the page keeps asking
  }
  const state = await rpc<PublicPaymentState>('quotation_payment_state', { p_token: t });
  return { state: state.state === 'READY' ? { ...state, last: 'PENDING' } : state, deliver: done?.invoiceId ?? undefined };
}

/** The client closed Checkout: a payment may still have gone through, so Razorpay is asked first. */
export async function paymentClosed(token: string): Promise<{ state: PublicPaymentState; deliver?: string }> {
  const t = parse(proposalTokenSchema, token);
  const r = await paymentState(t, true);
  if (r.state.state !== 'READY' || r.state.last === 'PENDING' || r.state.last === 'FAILED') return r;
  const row = await rpc<OrderRow | null>('quotation_payment_order', { p_token: t });
  if (!row?.orderId) return r;
  await rpc('quotation_payment_attempt', { p_order: row.orderId, p_payment: null, p_kind: 'CANCELLED', p_detail: 'The client closed the payment window.', p_source: 'CHECKOUT' });
  return { state: { ...r.state, last: 'CANCELLED' } };
}

export async function paymentInvoiceFile(token: string): Promise<{ url: string; fileName: string }> {
  const f = await rpc<{ provider: 'SUPABASE' | 'R2'; bucket: string; path: string; number: string } | null>('quotation_payment_file', { p_token: parse(proposalTokenSchema, token) });
  if (!f) throw new AppError('NOT_FOUND', 'The invoice is being prepared. Please try again in a minute.');
  const fileName = `${f.number.replace(/[^A-Za-z0-9._-]+/g, '-')}-paid-invoice.pdf`;
  return { url: await new StorageRepository().signedDownloadUrl(f.bucket, f.path, 120, fileName, f.provider), fileName };
}

// ---- Razorpay's webhook and the scheduled run ----------------------------------------------------------------------------------------------
const WEBHOOK_EVENTS = new Set(['payment.captured', 'payment.authorized', 'payment.failed', 'order.paid']);

export async function handleQuotationPaymentWebhook(raw: string, signature: string | undefined): Promise<Settled & { ignored?: boolean }> {
  const { config: cfg } = razorpaySetup();
  if (!cfg || !hasServiceClient()) throw new AppError('SERVICE_UNAVAILABLE', 'Online payments are not set up.');
  if (!webhookSignatureOk(raw, signature, cfg)) throw new AppError('UNAUTHENTICATED');
  let body: { event?: string; payload?: { payment?: { entity?: RzpPayment } } };
  try { body = JSON.parse(raw); } catch { throw new AppError('VALIDATION_ERROR', 'The event is not valid JSON.'); }
  const p = body.payload?.payment?.entity;
  if (!WEBHOOK_EVENTS.has(String(body.event)) || !p?.id || !p.order_id) return { matched: false, ignored: true };
  // the same event twice, or events out of order, change nothing twice: the database keys them on the payment
  return settle(new RazorpayClient(cfg), p, 'WEBHOOK');
}

/** Missed webhooks, payments still to book, invoices still to deliver. Never throws. */
export async function runQuotationPayments(limit = 10): Promise<Record<string, unknown>> {
  if (!hasServiceClient()) return { skipped: true };
  try {
    const due = await rpc<{ check: { orderId: string; mode: string }[]; deliver: string[] }>('quotation_payment_due', { p_limit: limit });
    const deliver = new Set(due.deliver);
    const { config: cfg } = razorpaySetup();
    let checked = 0;
    if (cfg) {
      const client = new RazorpayClient(cfg);
      for (const o of due.check.filter(x => x.mode === cfg.mode)) {
        const r = await checkOrder(client, o.orderId, 'CHECK').catch(() => null);
        if (r?.invoiceId) deliver.add(r.invoiceId);
        checked += 1;
      }
    }
    for (const id of deliver) await deliverPaymentInvoice(id);
    return { checked, delivered: deliver.size };
  } catch (e) {
    if (missingFunction(e)) return { skipped: true };
    console.error(JSON.stringify({ level: 'error', msg: 'online payments run failed', error: (e as Error)?.message }));
    return { error: 'FAILED' };
  }
}

// ---- Accounts > Online Payments ------------------------------------------------------------------------------------------------------------
export function paymentServerStatus(): { ready: boolean; mode: 'TEST' | 'LIVE' | null; problem: string | null } {
  const { config: cfg, problem } = razorpaySetup();
  return { ready: !!cfg && hasServiceClient(), mode: cfg?.mode ?? null, problem: problem ?? (hasServiceClient() ? null : 'The server has no service key.') };
}
export class OnlinePaymentService {
  constructor(private readonly db: SupabaseClient, private readonly invoices: GeneratedInvoiceService) {}
  private async call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) throw fromDatabaseError(error);
    return data as T;
  }
  list(q: { filter: string; page: number; pageSize: number }) { return this.call('accounts_quotation_payments', { p_filter: q.filter, p_offset: (q.page - 1) * q.pageSize, p_limit: q.pageSize }); }
  async settings() { return { ...(await this.call<Record<string, unknown>>('accounts_quotation_payment_settings')), server: paymentServerStatus() }; }
  async saveSettings(b: { enabled: boolean; actorId: string | null }) { await this.call('accounts_quotation_payment_settings_set', { p_enabled: b.enabled, p_actor: b.actorId }); return this.settings(); }
  /** Books what could not be booked, then finishes the invoice (PDF, e-mail, WhatsApp) as the Accounts person who pressed Retry. */
  async retry(id: string) {
    const r = await this.call<{ booked: boolean; error: string | null; invoiceId: string | null }>('accounts_quotation_payment_retry', { p_id: id });
    if (!r.booked || !r.invoiceId) throw new AppError('CONFLICT', r.error ?? 'The payment could not be booked.');
    return { booked: true, steps: (await this.invoices.deliver(r.invoiceId, { stage: 'PAID' })).steps };
  }
}
