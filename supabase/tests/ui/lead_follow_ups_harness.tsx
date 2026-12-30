import React from 'react';
import { createRoot } from 'react-dom/client';
import { AddLeadView, EditLeadView } from '../../../src/components/team-member/pipeline/LeadForms';
import { PipelineWorkspace } from '../../../src/components/team-member/pipeline/PipelineWorkspace';
import { LeadsWithFollowUps } from '../../../src/components/team-member/pipeline/LeadsWithFollowUps';
import { OpenLeadHost } from '../../../src/components/leads/OpenLeadHost';
import { openNotificationTarget } from '../../../src/components/notifications/openNotification';
import { PackagesAndPrices } from '../../../src/components/superadmin/PackagesAndPrices';
import './withAppFeedback';

/** The real Follow-ups tab and list, the lead form and "Packages and prices", with the CRM API answered in the page. window.__calls records every request. */
type Call = { method: string; path: string; query: string; body?: any };
const calls: Call[] = [];
const w = window as any;
w.__calls = calls;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const inDays = (n: number) => new Date(Math.floor(Date.now() / 60_000) * 60_000 + n * 86_400_000).toISOString();
let lead: any = {
  id: 'L1', lifecycleStage: 'LEAD', leadStatus: 'NEW', name: 'Ravi Patel', company: 'Ravi Traders', phone: '9829012345', whatsapp: null, email: null, city: 'Surat', address: null, businessCategory: null, leadSource: 'Referral',
  notes: null, alternatePhone: null, website: null, state: 'Gujarat', nextFollowUpAt: inDays(-1), expectedBudget: null, dealAmount: null, amountReceived: 0, amountVerified: 0, paymentStatus: 'NO_PAYMENT', paymentWorkflow: 'NONE',
  paymentDueDate: null, services: ['AI_CALLING'], owner: { id: 'u1', fullName: 'Asha Sales' }, createdBy: null, ownerId: 'u1', teamId: 't1', departmentId: 'd1', departmentName: 'Sales', stageChangedAt: inDays(-9), createdAt: inDays(-9),
  updatedAt: inDays(-9), onboarding: null, documents: [], documentTypes: [], activities: [], conversations: [], checklist: [], handover: null
};
let n = 1;
let items: any[] = [{ id: 'f1', dueAt: lead.nextFollowUpAt, purpose: 'DEMO', notes: 'Show the calling bot', status: 'PLANNED', outcome: null, by: 'Asha Sales', closedBy: null, closedAt: null }];
const answer = () => {
  const planned = items.filter(i => i.status === 'PLANNED').sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  lead = { ...lead, nextFollowUpAt: planned[0]?.dueAt ?? null };
  return { canEdit: !w.__readOnly, items: [...planned, ...items.filter(i => i.status !== 'PLANNED')] };
};
const plan = (b: any) => ({ id: `f${++n}`, dueAt: b.dueAt, purpose: b.purpose, notes: b.notes ?? null, status: 'PLANNED', outcome: null, by: 'Asha Sales', closedBy: null, closedAt: null });
const pack = (packageId: string, serviceName: string, plan: string, price: number | null, o: any = {}) => ({ packageId, category: 'AUTOMATION', serviceName, serviceCode: null, plan, planLabel: null, unitLabel: null, description: null, price, gstRate: 18,
  maxDiscountPct: 10, rechargeTier: null, messageType: null, ratePerMessage: null, purchasable: true, policyNote: null, isActive: true, priceConfirmed: price !== null, priceConfirmedAt: null, ...o });
let packs: any[] = [pack('P1', 'AI Calling Bot', 'MONTHLY', 1000), pack('P2', 'AI Calling Bot', 'ANNUAL', 9000), pack('P3', 'Smart Reply', 'MONTHLY', null)];
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  const method = (init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname.replace('/api/v1', ''), query: url.search, body });
  const p = url.pathname.replace('/api/v1', '');
  if (w.__fail && method !== 'GET') return json({ code: 'CONFLICT', message: w.__fail }, 409);
  if (p === '/pipeline/services') return json([{ code: 'AI_CALLING', name: 'AI Calling', category: 'Messaging & AI', requirements: [] }]);
  if (p === '/pipeline/follow-ups') {
    const view = url.searchParams.get('view');
    const rows = answer().items.map((i: any) => ({ ...i, leadId: 'L1', leadName: lead.name, company: lead.company, phone: lead.phone, lifecycleStage: 'LEAD', owner: lead.owner }));
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const late = (i: any) => i.status === 'PLANNED' && new Date(i.dueAt) < start;
    const coming = (i: any) => i.status === 'PLANNED' && new Date(i.dueAt).getTime() >= start.getTime() + 86_400_000;
    const list = rows.filter((i: any) => (view === 'OVERDUE' ? late(i) : view === 'UPCOMING' ? coming(i) : view === 'CLOSED' ? i.status !== 'PLANNED' : i.status === 'PLANNED' && !late(i) && !coming(i)));
    return json({ items: list, total: list.length, page: 1, pageSize: 25, counts: { overdue: rows.filter(late).length, today: 0, upcoming: rows.filter(coming).length },
      owners: [{ id: 'u1', fullName: 'Asha Sales', open: 1 }, { id: 'u2', fullName: 'Binu Sales', open: 0 }] });
  }
  const f = /^\/pipeline\/leads\/L1\/follow-ups(?:\/(\w+)(?:\/(close|cancel))?)?$/.exec(p);
  if (f) {
    const it = items.find(i => i.id === f[1]);
    if (method === 'POST' && !f[1]) items = [...items, plan(body)];
    else if (method === 'PATCH') Object.assign(it, body);
    else if (f[2] === 'cancel') Object.assign(it, { status: 'CANCELLED', outcome: body.reason ?? null, closedBy: 'Asha Sales', closedAt: new Date().toISOString() });
    else if (f[2] === 'close') { Object.assign(it, { status: body.outcome === 'NO_ANSWER' ? 'NO_ANSWER' : 'DONE', outcome: body.summary, closedBy: 'Asha Sales', closedAt: new Date().toISOString() }); if (body.next) items = [...items, plan(body.next)]; }
    return json(answer(), method === 'POST' && !f[1] ? 201 : 200);
  }
  if (p === '/pipeline/reports/conversion-employee') return json({ report: 'CONVERSION_EMPLOYEE', restricted: false, rows: [{ key: 'u1', name: 'Asha Sales', total: 4, open: 2, won: 1, lost: 1, wonAmount: 5000, conversionPct: 25, winRatePct: 50 }], totals: { total: 4, open: 2, won: 1, lost: 1, wonAmount: 5000, conversionPct: 25, winRatePct: 50 } });
  if (p === '/pipeline/board/overview') return json({ total: 4, stages: {}, followUpsDue: 0, byEmployee: [], byDepartment: [] });
  if (p === '/pipeline/leads' && method === 'POST') return json({ ...lead, ...body }, 201);
  if (p === '/pipeline/leads/L1' && method === 'PATCH') { lead = { ...lead, ...body }; return json(lead); }
  if (p === '/pipeline/customers/L1') return json(lead);
  if (p.endsWith('/stage') && method === 'GET') return json({ stage: 'ASSIGNED', lifecycleStage: 'LEAD', canChange: true, next: ['CONTACTED'], lostReasons: [], history: [] });
  if (p === '/customers' || p === '/pipeline/customers' || p === '/pipeline/leads') return json({ items: [], total: 0, page: 1, pageSize: 20 });
  if (p === '/catalog/packages' && method === 'GET') return json({ canManage: true, items: packs });
  if (p === '/catalog/packages' && method === 'POST') { const k = pack(body.packageId ?? 'PKG-NEW', body.serviceName, body.plan, body.price === null ? null : Number(body.price), body); packs = [...packs, k]; return json(k, 201); }
  const d = /^\/catalog\/packages\/(\w+)\/(details|history)$/.exec(p);
  if (d && d[2] === 'history') return json([{ at: inDays(-1), by: 'Managing Director', before: { price: 1000, gstRate: 18, maxDiscountPct: 10, isActive: true }, after: { price: 1200, gstRate: 18, maxDiscountPct: 10, isActive: true }, reason: 'New year price' }]);
  if (d) { packs = packs.map(k => (k.packageId === d[1] ? { ...k, ...body } : k)); return json({ ...packs.find(k => k.packageId === d[1]), othersLinked: body.sameService ? 1 : 0 }); }
  if (p.endsWith('/journey') || p.includes('subscription') || p.endsWith('/payment-overview')) return json({ code: 'NOT_FOUND', message: 'Nothing here yet.' }, 404);
  return json([]);
};
const root = createRoot(document.getElementById('root')!);
let k = 0;
const show = (el: React.ReactElement) => root.render(<React.Fragment key={++k}><main className="p-3">{el}</main></React.Fragment>);
w.mountLead = () => show(<EditLeadView id="L1" onBack={() => undefined} onMovedToPotential={() => undefined} />);
w.mountLeads = () => show(<PipelineWorkspace section="leads" counts={null} board onNavigate={() => undefined} />);
w.mountManager = () => show(<LeadsWithFollowUps><p>The team list</p></LeadsWithFollowUps>);
w.mountAdd = () => show(<AddLeadView onCancel={() => undefined} onSaved={id => { w.__saved = id; }} />);
w.mountHost = (signedIn: boolean) => { w.__profile = signedIn ? { id: 'u1', role: 'TEAM_MEMBER' } : null; show(<><p>Another screen</p><OpenLeadHost /></>); };
w.openNotification = openNotificationTarget;
w.mountPackages = () => show(<PackagesAndPrices />);
