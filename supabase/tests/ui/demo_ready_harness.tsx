import React from 'react';
import { createRoot } from 'react-dom/client';
import { CrocodialDemoReadyPanel } from '../../../src/components/crocodial/CrocodialDemoReadyPanel';
import './withAppFeedback';

/** The Demo Ready panel (20270413000100) with the CRM API answered in the page; every request is kept in window.__calls. */
const w = window as any;
w.__calls = [];
w.__missing = false;
w.__noAutobook = false;   // the answer before 20270423000100 has no Auto-book part
const state = {
  connectionId: 'c1', mode: 'OFF', statuses: [] as string[], activatedAt: null as string | null, updatedAt: null, updatedBy: null,
  counts: { PREVIEW: 3, HANDED_OVER: 0, OWN_LEAD: 1 },
  recent: [
    { id: 3, externalLeadId: 7003, fromStatus: 'Contacted', toStatus: 'Demo Ready', observedAt: '2027-04-13T06:00:00Z', mode: 'ON', outcome: 'OWN_LEAD', detail: "Biz One's own lead: Demo required on their Demos board.", processedAt: '2027-04-13T06:01:00Z', leadId: 'l3', leadName: 'Rao Traders', businessAssociate: { id: 'b1', name: 'Biz One' } },
    { id: 2, externalLeadId: 7002, fromStatus: 'Interested', toStatus: 'Demo Ready', observedAt: '2027-04-13T05:00:00Z', mode: 'PREVIEW', outcome: 'PREVIEW', detail: 'Preview: would hand it to Biz One and mark Demo required.', processedAt: '2027-04-13T05:01:00Z', leadId: 'l2', leadName: 'Gupta Sweets', businessAssociate: { id: 'b1', name: 'Biz One' } },
    { id: 1, externalLeadId: 7001, fromStatus: 'Interested', toStatus: 'Demo Ready', observedAt: '2027-04-13T04:00:00Z', mode: 'PREVIEW', outcome: 'NOT_TELECALLER', detail: null, processedAt: null, leadId: 'l1', leadName: null, businessAssociate: null }
  ],
  statusesSeen: ['demo ready', 'interested'],
  autobook: { mode: 'OFF', serviceCode: null as string | null, service: null as string | null, language: null as string | null, leadMinutes: 120, confirmMinutes: 60 },
  autobookCounts: { BOOKED: 2, SKIPPED: 1 }
};
// the latest change was booked automatically (20270423000100)
Object.assign(state.recent[0], { autobookState: 'BOOKED', autobookDetail: 'Booked with Biz One on 14 Apr 11:00 AM; waiting for their confirmation (by 14 Apr 10:00 AM).', autobookDemoId: 'd1' });
const SERVICES = [{ code: 'WA_API', name: 'WhatsApp API', category: 'Messaging', onboardingItems: [] }, { code: 'WEB', name: 'Website', category: 'Web', onboardingItems: [] }];
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  const method = (init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const p = url.pathname.replace('/api/v1', '');
  w.__calls.push({ method, path: p, body });
  if (p === '/crocodial/connections/c1/demo-ready') {
    if (w.__missing) return json({ code: 'NOT_FOUND', message: 'Not found.' }, 404);
    if (method === 'POST') { Object.assign(state, { mode: body.mode, statuses: body.statuses, activatedAt: '2027-04-13T06:00:00Z', updatedBy: 'The MD' }); }
    return json(w.__noAutobook ? { ...state, autobook: undefined, autobookCounts: undefined } : state);
  }
  if (p === '/crocodial/connections/c1/demo-ready/autobook' && method === 'POST') {
    state.autobook = { ...body, service: SERVICES.find(x => x.code === body.serviceCode)?.name ?? null };
    return json(state);
  }
  if (p === '/pipeline/services') return json(SERVICES);
  return json({ code: 'NOT_FOUND', message: 'Not found.' }, 404);
};
w.mountPanel = () => createRoot(document.getElementById('root')!).render(<div className="p-3 max-w-3xl"><CrocodialDemoReadyPanel connectionId="c1" /></div>);
