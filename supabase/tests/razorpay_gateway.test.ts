// Razorpay Payment Gateway settings and signatures (server/payments/razorpay.ts): Test Mode by default, a live key alone is ignored, RazorpayX settings are
// never used for it, and both signatures are checked against Razorpay's documented formula.
import { createHmac } from 'node:crypto';
import { checkoutSignatureOk, razorpaySetup, webhookSignatureOk } from '../../server/payments/razorpay.js';

let passed = 0;
const check = (ok: boolean, label: string, extra?: unknown) => { if (!ok) { console.error(`FAILED: ${label}`, extra ?? ''); process.exit(1); } passed++; console.log(`ok - ${label}`); };
const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const good = { RAZORPAY_KEY_ID: 'rzp_test_a', RAZORPAY_KEY_SECRET: 's', RAZORPAY_WEBHOOK_SECRET: '0123456789abcdef' };
check(razorpaySetup(env({})).config === null && /RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET/.test(razorpaySetup(env({})).problem!), 'nothing set: off, and the missing names are listed');
check(razorpaySetup(env({ RAZORPAYX_KEY_ID: 'rzp_test_x', RAZORPAYX_KEY_SECRET: 'x', RAZORPAYX_WEBHOOK_SECRET: '0123456789abcdef' })).config === null, 'the RazorpayX payout keys are not used');
const cfg = razorpaySetup(env(good)).config!;
check(cfg.mode === 'TEST' && cfg.baseUrl === 'https://api.razorpay.com/v1', 'a test key works in Test Mode');
check(razorpaySetup(env({ ...good, RAZORPAY_KEY_ID: 'rzp_live_a' })).config === null, 'a live key alone is ignored');
check(razorpaySetup(env({ ...good, RAZORPAY_KEY_ID: 'rzp_live_a', RAZORPAY_LIVE_PAYMENTS: 'true' })).config === null, 'and with anything but "approved"');
check(razorpaySetup(env({ ...good, RAZORPAY_KEY_ID: 'rzp_live_a', RAZORPAY_LIVE_PAYMENTS: 'approved' })).config?.mode === 'LIVE', 'a live key works once approved');
check(razorpaySetup(env({ ...good, RAZORPAY_WEBHOOK_SECRET: 'short' })).config === null, 'a short webhook secret is refused');
check(!razorpaySetup(env({ ...good, RAZORPAY_KEY_ID: 'nonsense' })).config && !JSON.stringify(razorpaySetup(env({ ...good, RAZORPAY_KEY_ID: 'nonsense', RAZORPAY_KEY_SECRET: 'topsecret' }))).includes('topsecret'), 'a wrong key id is refused without repeating the secret');
const sig = createHmac('sha256', 's').update('order_1|pay_1').digest('hex');
check(checkoutSignatureOk('order_1', 'pay_1', sig, cfg) && !checkoutSignatureOk('order_1', 'pay_2', sig, cfg) && !checkoutSignatureOk('order_1', 'pay_1', undefined, cfg) && !checkoutSignatureOk('order_1', 'pay_1', '', cfg), 'the checkout signature fits its own order and payment only');
const raw = '{"event":"payment.captured"}';
const hook = createHmac('sha256', good.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');
check(webhookSignatureOk(raw, hook, cfg) && !webhookSignatureOk(`${raw} `, hook, cfg) && !webhookSignatureOk(raw, createHmac('sha256', 's').update(raw).digest('hex'), cfg), 'the webhook signature covers the exact body with the webhook secret');
console.log(`=== RAZORPAY GATEWAY TESTS PASSED (${passed}) ===`);
