import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Razorpay Payment Gateway: money coming IN from clients (docs/QUOTATION_PAYMENTS.md). Separate from RazorpayX payouts (server/payouts/razorpayx.ts):
 * other keys, another webhook. The keys are server settings only: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.
 * A live key is ignored until RAZORPAY_LIVE_PAYMENTS=approved is set as well, so pasting one by mistake cannot collect real money.
 */
export interface RazorpayConfig { keyId: string; keySecret: string; webhookSecret: string; baseUrl: string; mode: 'TEST' | 'LIVE' }

export function razorpaySetup(env: NodeJS.ProcessEnv = process.env): { config: RazorpayConfig | null; problem: string | null } {
  const keyId = (env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const missing = [!keyId && 'RAZORPAY_KEY_ID', !keySecret && 'RAZORPAY_KEY_SECRET', !webhookSecret && 'RAZORPAY_WEBHOOK_SECRET'].filter(Boolean);
  if (missing.length) return { config: null, problem: `Not set on the server: ${missing.join(', ')}.` };
  if (webhookSecret.length < 16) return { config: null, problem: 'RAZORPAY_WEBHOOK_SECRET must have at least 16 characters.' };
  const mode = keyId.startsWith('rzp_test_') ? 'TEST' as const : keyId.startsWith('rzp_live_') ? 'LIVE' as const : null;
  if (!mode) return { config: null, problem: 'RAZORPAY_KEY_ID must start with rzp_test_ (or rzp_live_).' };
  if (mode === 'LIVE' && (env.RAZORPAY_LIVE_PAYMENTS || '').trim() !== 'approved') return { config: null, problem: 'A live key is set, but real payments are not approved (RAZORPAY_LIVE_PAYMENTS).' };
  return { config: { keyId, keySecret, webhookSecret, mode, baseUrl: (env.RAZORPAY_BASE_URL || 'https://api.razorpay.com/v1').trim().replace(/\/+$/, '') }, problem: null };
}

export interface RzpPayment {
  id: string; order_id: string | null; amount: number; currency: string; status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  method?: string | null; created_at?: number | null; error_description?: string | null;
}

export class RazorpayError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export class RazorpayClient {
  constructor(private readonly cfg: RazorpayConfig, private readonly fetchImpl: typeof fetch = (u, i) => fetch(u, i)) {}

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.cfg.baseUrl}${path}`, {
      method,
      headers: { authorization: `Basic ${Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString('base64')}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8_000)
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } } & T;
    if (!res.ok) throw new RazorpayError(res.status, (json.error?.description || `Razorpay answered ${res.status}.`).slice(0, 300));
    return json;
  }

  /** The order carries the exact amount: Razorpay Checkout cannot collect another one for it. Payments of it are captured by themselves. */
  createOrder(o: { amountPaise: number; receipt: string; quotationNo: string }) {
    return this.call<{ id: string; amount: number; currency: string }>('POST', '/orders', {
      amount: o.amountPaise, currency: 'INR', receipt: o.receipt.slice(0, 40), payment_capture: 1, notes: { quotation: o.quotationNo, source: 'amuwa-crm' }
    });
  }
  payment(id: string) { return this.call<RzpPayment>('GET', `/payments/${encodeURIComponent(id)}`); }
  async orderPayments(orderId: string) { return (await this.call<{ items?: RzpPayment[] }>('GET', `/orders/${encodeURIComponent(orderId)}/payments`)).items ?? []; }
  capture(p: { id: string; amount: number; currency: string }) { return this.call<RzpPayment>('POST', `/payments/${encodeURIComponent(p.id)}/capture`, { amount: p.amount, currency: p.currency }); }
}

const sameHex = (want: string, given: string | undefined) => {
  const a = Buffer.from(want), b = Buffer.from((given ?? '').trim());
  return a.length === b.length && timingSafeEqual(a, b);
};
/** What Checkout hands the browser after a payment: HMAC-SHA256 of "order|payment" with the key secret. */
export const checkoutSignatureOk = (orderId: string, paymentId: string, signature: string | undefined, cfg: RazorpayConfig) =>
  sameHex(createHmac('sha256', cfg.keySecret).update(`${orderId}|${paymentId}`).digest('hex'), signature);
/** The webhook's X-Razorpay-Signature: HMAC-SHA256 of the raw body with the webhook secret. */
export const webhookSignatureOk = (raw: string, signature: string | undefined, cfg: RazorpayConfig) =>
  sameHex(createHmac('sha256', cfg.webhookSecret).update(raw).digest('hex'), signature);
