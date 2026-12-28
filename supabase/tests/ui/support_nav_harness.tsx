import React from 'react';
import { createRoot } from 'react-dom/client';
import { SupportMemberDashboard } from '../../../src/components/support-member/SupportMemberDashboard';
import { SupportLeadDashboard } from '../../../src/components/support-lead/SupportLeadDashboard';
import { DepartmentProvider } from '../../../src/context/DepartmentContext';
import { GlobalSearchProvider } from '../../../src/components/search/GlobalSearch';
import { openSync } from '../../../src/components/business-associate/syncEvents';
import './withAppFeedback';

/**
 * The real Support Team Member / Team Lead dashboards with the API answered in the page: /ba/metrics decides whether a Sales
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
  w.__calls.push(p);
  if (p === '/ba/metrics') return json(METRICS(w.__held ?? 0));
  if (p === '/bugs/access') return json({ isDeveloper: false, isLead: false, developers: [] });
  if (p === '/notices/unread-count') return json({ unread: 0 });
  if (p === '/chat/unread') return json({ total: 0, conversations: [] });
  if (p === '/pipeline/customers') return json({ items: [], total: 0, page: 1, pageSize: 12 });
  return json({ code: 'NOT_FOUND', message: 'not faked' }, 404);
};
w.mount = (who: 'ba' | 'se', held = 0) => {
  w.__held = held;
  w.__profile = { id: 'u1', fullName: who === 'ba' ? 'Biz Asha' : 'Sales Ravi', role: who === 'lead' ? 'TEAM_HEAD' : 'TEAM_MEMBER',
    email: 'x@example.com', department: { name: 'Wabastore', slug: 'wabastore' }, team: { name: 'Support', division: 'SUPPORT' } };
  createRoot(document.getElementById('root')!).render(<DepartmentProvider><GlobalSearchProvider userId="u1">{who === 'lead' ? <SupportLeadDashboard /> : <SupportMemberDashboard />}</GlobalSearchProvider></DepartmentProvider>);
};
