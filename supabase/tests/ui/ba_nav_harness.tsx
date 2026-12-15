import React from 'react';
import { createRoot } from 'react-dom/client';
import { BusinessAssociateDashboard } from '../../../src/components/business-associate/BusinessAssociateDashboard';
import { GlobalSearchProvider } from '../../../src/components/search/GlobalSearch';
import { openSync } from '../../../src/components/business-associate/syncEvents';
import './withAppFeedback';

/**
 * The real Sales dashboard (Business Associate / Sales Executive) with the API answered in the page: /ba/metrics decides whether a Sales
 * Executive has held a hand-over (window.__held); everything else a page asks gets an empty answer or "not found". window.__calls records
 * every API request (for the request count).
 */
const w = window as any;
w.__calls = [];
w.openSync = openSync;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 300 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);
const METRICS = (held: number) => ({ today: '2027-04-10', totalAssignedLeads: held, hotLeads: 0, mediocreLeads: 0, coldLeads: 0, pendingDemos: 0, upcomingDemos: 0, todaysDemos: 0,
  completedDemos: 0, cancelledDemos: 0, pendingFollowUps: 0 });
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const p = url.pathname.replace('/api/v1', '');
  // My appointments (Appointo V1) is checked for the filter it asks with
  w.__calls.push(p === '/field-visits/my-added-leads' ? p + url.search : p);
  if (p === '/field-visits/my-added-leads') return json({ total: 1, page: 1, pageSize: 20, items: [{
    leadId: 'l1', name: 'Field Lead One', company: 'One Traders', phone: '9800000001', status: 'ASSIGNED', createdAt: '2027-04-08T05:00:00Z', assignedTo: 'Tara TC',
    assignedAt: '2027-04-08T06:00:00Z', stage: 'LEAD', hasPhoto: false, location: null, temperature: 'HOT', demoStatus: 'DEMO_SCHEDULED', businessAssociate: 'Ravi BA',
    demo: { id: 'd1', startsAt: '2027-04-12T05:30:00Z', status: 'SCHEDULED', lifecycle: 'SCHEDULED', presenter: 'Bina BA', meetingLink: 'https://meet.google.com/abc-defg-hij' } }] });
  // Appointo for a Sales Executive (20270505000100): window.__appointo set answers its list; otherwise the answer from before the migration
  if (p === '/demo-pipeline/appointo/mine') {
    w.__calls.push(p + url.search);
    if (!w.__appointo) return json({ total: 0, page: 1, pageSize: 20, counts: { all: 0, demoReady: 0, demoScheduled: 0, demoDone: 0 }, items: [], unavailable: true });
    const person = (id: string, name: string) => ({ id, name });
    return json({ total: 1, page: 1, pageSize: 20, counts: { all: 2, demoReady: 1, demoScheduled: 1, demoDone: 0 }, items: [{
      id: 'c2', leadId: 'l2', clientName: 'Royal Salon', businessName: 'Royal Salon Pvt', phone: '9800000002', email: null, leadTemperature: 'HOT', demoStatus: 'DEMO_REQUIRED',
      demoStatusChangedAt: '2027-04-09T05:00:00Z', businessAssociate: person('b1', 'Bina BA'), demo: null, followUpDate: null, lastUpdated: '2027-04-09T05:00:00Z',
      appointoStatus: 'DEMO_READY', canSchedule: true,
      request: { source: 'SALES_EXECUTIVE', sourceLabel: 'Sales Executive', requestedBy: person('u1', 'Sales Ravi'), designation: 'Sales Executive', department: person('d1', 'Wabastore'),
        requestedAt: '2027-04-09T05:00:00Z', leadGeneration: { channel: 'Sales Pipeline', recorded: 'Referral' }, leadCreator: person('u1', 'Sales Ravi'), bookedBy: null, bookedAt: null,
        scheduledAt: null, presenter: null, appointoStatus: 'DEMO_READY' } }] });
  }
  if (p === '/ba/metrics') return json(METRICS(w.__held ?? 0));
  // Sales pipeline › My clients: one client whose demo time has passed while it is still Scheduled (the database sends it as lastDemo)
  if (p === '/ba/contacts') return json({ total: 1, page: 1, pageSize: 20, counts: {}, filterCounts: { ALL: 1 }, items: [{
    id: 'c1', leadId: 'l1', name: 'Ravi', company: 'Ravi Sweets', phone: '9800000002', email: null, leadSource: 'Crocodial', telecaller: 'Tara TC', telecallerId: 't1',
    assignedAt: '2027-04-01T05:00:00Z', businessAssociate: 'Biz Asha', assignedTo: 'u1', stage: 'DEMO_SCHEDULED', stageChangedAt: '2027-04-02T05:00:00Z', nextFollowUp: null,
    quotation: null, nextDemo: null, scope: null, lastContactedAt: '2027-04-02T05:00:00Z', lastDemo: { id: 'd1', startsAt: '2027-04-03T05:30:00Z', status: 'SCHEDULED' } }] });
  if (p === '/bugs/access') return json({ isDeveloper: false, isLead: false, developers: [] });
  if (p === '/notices/unread-count') return json({ unread: 0 });
  if (p === '/chat/unread') return json({ total: 0, conversations: [] });
  return json({ code: 'NOT_FOUND', message: 'not faked' }, 404);
};
w.mount = (who: 'ba' | 'se', held = 0, appointo = false) => {
  w.__held = held;
  w.__appointo = appointo;
  w.__profile = { id: 'u1', fullName: who === 'ba' ? 'Biz Asha' : 'Sales Ravi', role: 'TEAM_MEMBER', salesSubRole: who === 'ba' ? 'BUSINESS_ASSOCIATE' : null,
    email: 'x@example.com', department: { name: 'Wabastore', slug: 'wabastore' }, team: { name: 'Sales', division: 'SALES' } };
  createRoot(document.getElementById('root')!).render(<GlobalSearchProvider userId="u1"><BusinessAssociateDashboard /></GlobalSearchProvider>);
};
