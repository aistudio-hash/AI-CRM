import React from 'react';
import { createRoot } from 'react-dom/client';
import { CustomerQuickView } from '../../../src/components/team-member/pipeline/CustomerQuickView';
import './withAppFeedback';

/** The real customer pop-up (lead workspace) with the CRM API answered in the page. window.__calls records every request. */
type Call = { method: string; path: string; body?: any };
const calls: Call[] = [];
const w = window as any;
w.__calls = calls;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const lead = (o: Record<string, unknown> = {}) => ({
  id: 'L1', lifecycleStage: 'LEAD', leadStatus: 'NEW', name: 'Ravi Patel', company: 'Ravi Traders', phone: '9829012345', whatsapp: null, email: 'ravi@example.com', city: 'Surat', address: null,
  businessCategory: null, leadSource: 'Referral', notes: null, nextFollowUpAt: null, expectedBudget: null, dealAmount: null, amountReceived: 0, amountVerified: 0, paymentStatus: 'NO_PAYMENT',
  paymentWorkflow: 'NONE', paymentDueDate: null, services: ['AI_CALLING'], owner: { id: 'u1', fullName: 'Asha Sales' }, createdBy: null, ownerId: 'u1', teamId: 't1', departmentId: 'd1',
  stageChangedAt: '2026-12-20T05:00:00Z', createdAt: '2026-12-20T05:00:00Z', updatedAt: '2026-12-20T05:00:00Z', onboarding: null, documents: [], documentTypes: [],
  activities: [{ id: 'a1', customerId: 'L1', actorId: 'u1', type: 'LEAD_CREATED', note: 'Lead created', occurredAt: '2026-12-20T05:00:00Z' }],
  conversations: [{ id: 'cv1', note: 'First call went well', author: { fullName: 'Asha Sales' }, occurredAt: '2026-12-20T06:00:00Z' }], checklist: [], handover: null, ...o
});
let prices: any = { canView: true, canEdit: true, items: [] };
// a stand-in for the database's calculation: 18 % GST, the discount taken off the line; the real arithmetic is tested in SQL
const unit: Record<string, number> = { P1: 1000, P2: 9000 };
const price = (b: any, n: number) => {
  const lines = b.items.map((it: any, i: number) => {
    const amount = unit[it.packageId] * it.quantity; const discount = amount * (it.discountPct ?? 0) / 100; const taxable = amount - discount; const gst = b.gstApplicable ? taxable * 0.18 : 0;
    return { position: i + 1, serviceCode: 'AI_CALLING', name: 'AI Calling', packageId: it.packageId, planLabel: it.packageId === 'P1' ? 'Monthly' : 'Annual', quantity: it.quantity, unitPrice: unit[it.packageId], discountPct: it.discountPct ?? 0, gstRate: b.gstApplicable ? 18 : 0, amount, discount, taxable, gst, total: taxable + gst };
  });
  const sum = (k: string) => lines.reduce((a: number, l: any) => a + l[k], 0);
  return { lines, subtotal: sum('amount'), discountTotal: sum('discount'), taxableTotal: sum('taxable'), taxTotal: sum('gst'), total: sum('total'), needsApproval: sum('discount') > 0, n };
};
let interactions: any = { canLog: true, count: 0, lastContactedAt: null, items: [] };
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  const method = (init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, body });
  const p = url.pathname.replace('/api/v1', '');
  if (p === '/pipeline/services') return json([{ code: 'AI_CALLING', name: 'AI Calling', category: 'Messaging & AI', requirements: [] }]);
  if (p === '/pipeline/customers/L1') return json(lead(w.__customer ? { lifecycleStage: 'CUSTOMER' } : {}));
  if (p.endsWith('/payment-overview')) return json({ dealAmount: null, agreedAmount: null, taxBasis: null, verified: 0, pending: 0, balance: 0, payments: [] });
  if (p.endsWith('/stage') && method === 'GET') return json({ stage: 'ASSIGNED', lifecycleStage: 'LEAD', canChange: true, next: ['CONTACTED', 'LOST'], lostReasons: [{ code: 'NOT_NOW', label: 'Not now' }], history: [] });
  if (p.endsWith('/demo') && method === 'GET') return json((window as any).__noDemo
    ? { leadId: 'lead-1', temperature: null, demoStatus: null, businessAssociate: null, demo: null }
    : { leadId: 'lead-1', temperature: 'HOT', demoStatus: 'SCHEDULED', stage: 'DEMO', businessAssociate: { id: 'ba1', name: 'Meera Rao' },
        demo: { id: 'd1', contactId: 'c1', title: 'AI Calling demo', startsAt: '2026-12-30T10:00:00Z', endsAt: '2026-12-30T10:45:00Z', status: 'SCHEDULED', serviceCode: 'AI_CALLING', service: 'AI Calling',
          language: 'English', noShow: null, lifecycle: 'SCHEDULED', allocationReason: 'Least busy this week', createdAt: '2026-12-24T05:00:00Z' } });
  if (p.endsWith('/quotations') && method === 'GET') return json({ total: 2, items: [
    { id: 'q1', number: 'Q-1001', revision: 1, status: 'SENT', total: 12980, needsApproval: false, approvalStatus: 'NONE', owner: { id: 'u1', name: 'Asha Sales' }, createdAt: '2026-12-20T05:00:00Z', sentAt: '2026-12-21T05:00:00Z' },
    { id: 'q2', number: 'Q-1002', revision: 2, status: 'DRAFT', total: 11000, needsApproval: true, approvalStatus: 'PENDING', owner: { id: 'u1', name: 'Asha Sales' }, createdAt: '2026-12-22T05:00:00Z', sentAt: null }] });
  if (p.endsWith('/interactions') && method === 'GET') return json(interactions);
  if (p.endsWith('/interactions') && method === 'POST') {
    if (w.__fail) return json({ code: 'VALIDATION_ERROR', message: 'The next action must be in the future.' }, 422);
    interactions = { canLog: true, count: interactions.count + 1, lastContactedAt: '2026-12-24T05:00:00Z',
      items: [{ id: 'i' + interactions.count, channel: body.channel, outcome: body.outcome, summary: body.summary, requirements: body.requirements ?? null, objections: body.objections ?? null,
        nextAction: body.nextAction ?? null, nextActionAt: body.nextActionAt ?? null, by: 'Asha Sales', at: '2026-12-24T05:00:00Z' }, ...interactions.items] };
    return json(interactions, 201);
  }
  // price versions (docs/LEAD_PRICE_VERSIONS.md): the real numbers are the database's; the page only shows what the answer says
  if (p === '/catalog/packages') return json({ canManage: false, items: [
    { packageId: 'P1', category: 'AUTOMATION', serviceName: 'AI Calling', serviceCode: 'AI_CALLING', plan: 'MONTHLY', planLabel: 'Monthly', unitLabel: null, description: null, price: 1000, gstRate: 18, maxDiscountPct: 10, rechargeTier: null, messageType: null, ratePerMessage: null, purchasable: true, policyNote: null, isActive: true, priceConfirmed: true, priceConfirmedAt: null },
    { packageId: 'P2', category: 'AUTOMATION', serviceName: 'AI Calling', serviceCode: 'AI_CALLING', plan: 'ANNUAL', planLabel: 'Annual', unitLabel: null, description: null, price: 9000, gstRate: 18, maxDiscountPct: 10, rechargeTier: null, messageType: null, ratePerMessage: null, purchasable: true, policyNote: null, isActive: true, priceConfirmed: true, priceConfirmedAt: null },
    { packageId: 'PX', category: 'ADDON', serviceName: 'Unpriced', serviceCode: 'AI_CALLING', plan: 'ONE_TIME', planLabel: null, unitLabel: null, description: null, price: null, gstRate: 18, maxDiscountPct: null, rechargeTier: null, messageType: null, ratePerMessage: null, purchasable: true, policyNote: null, isActive: true, priceConfirmed: false, priceConfirmedAt: null }] });
  if (p.endsWith('/prices/preview')) {
    if (w.__failPrice) return json({ code: 'VALIDATION_ERROR', message: 'One of these packages has no confirmed price yet.' }, 422);
    return json(price(body, 0));
  }
  if (p.endsWith('/prices') && method === 'GET') return json(w.__noPrices ? { canView: false, canEdit: false, items: [] } : prices);
  if (p.endsWith('/prices') && method === 'POST') {
    const v = { ...price(body, prices.items.length), id: 'v' + prices.items.length, version: prices.items.length + 1, status: 'CURRENT', previousTotal: prices.items[0]?.total ?? null, reason: body.reason ?? null, by: 'Asha Sales', at: '2026-12-24T05:00:00Z', gstApplicable: body.gstApplicable };
    prices = { canView: true, canEdit: true, items: [v, ...prices.items.map((x: any) => ({ ...x, status: 'SUPERSEDED' }))] };
    return json(prices, 201);
  }
  return json([]);
};
w.mountWorkspace = () => createRoot(document.getElementById('root')!).render(<CustomerQuickView id="L1" title="Ravi Traders" onClose={() => (w.__closed = true)} />);
