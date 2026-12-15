import React from 'react';
import { createRoot } from 'react-dom/client';
import { AccountsDashboard } from '../../../src/components/accounts/AccountsDashboard';
import { DepartmentProvider } from '../../../src/context/DepartmentContext';
import { GlobalSearchProvider } from '../../../src/components/search/GlobalSearch';
import './withAppFeedback';

/**
 * The real Accounts dashboard with the API answered in the page: /accounts/desk/me decides whether the accountant's desk (GST, Customers) is
 * shown (window.__desk); /accounts/desk/other-label keeps the renamed Other card (window.__label); everything else a page asks gets "not
 * found". window.__calls records every API request.
 */
const w = window as any;
w.__calls = [];
// the stored label survives a reload of the page, as the database does
w.__label = sessionStorage.getItem('otherLabel') ?? 'Other';
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 300 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const p = url.pathname.replace('/api/v1', '');
  const method = (init?.method || 'GET').toUpperCase();
  w.__calls.push(`${method} ${p}`);
  if (p === '/accounts/desk/me') return json({ desk: !!w.__desk });
  if (p === '/accounts/desk/other-label' && method === 'GET') return json({ label: w.__label });
  if (p === '/accounts/desk/other-label' && method === 'PATCH') {
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (w.__labelFails) return json({ code: 'CONFLICT', message: 'Renaming needs the latest database update.' }, 409);
    w.__label = body.label;
    sessionStorage.setItem('otherLabel', body.label);
    return json({ label: w.__label });
  }
  if (p === '/accounts/finance/departments') return json([
    { departmentId: 'd1', name: 'Wabastore', slug: 'wabastore', income: 5000, incomeCount: 2, expenses: 700, expenseCount: 2, expensesPending: 0, net: 4300 },
    { departmentId: null, name: 'Other', slug: 'other', isOther: true, income: 0, incomeCount: 0, expenses: 500, expenseCount: 1, expensesPending: 0, net: -500 }]);
  if (p === '/accounts/finance/division-summary') {
    const q = Object.fromEntries(url.searchParams);
    w.__divQueries = [...(w.__divQueries ?? []), q];
    const all = [
      { departmentId: 'd1', department: 'Whatsbox', slug: 'whatsbox', division: 'SALES', income: 1000, incomeCount: 2, expense: 200, expenseCount: 1, net: 800 },
      { departmentId: 'd1', department: 'Whatsbox', slug: 'whatsbox', division: 'SUPPORT', income: 500, incomeCount: 1, expense: 0, expenseCount: 0, net: 500 },
      { departmentId: 'd2', department: 'Wabastore', slug: 'wabastore', division: 'SALES', income: 0, incomeCount: 0, expense: 0, expenseCount: 0, net: 0 },
      { departmentId: 'd2', department: 'Wabastore', slug: 'wabastore', division: 'SUPPORT', income: 300, incomeCount: 1, expense: 450, expenseCount: 2, net: -150 },
      { departmentId: 'd2', department: 'Wabastore', slug: 'wabastore', division: 'UNCLASSIFIED', income: 40, incomeCount: 1, expense: 0, expenseCount: 0, net: 40 }];
    return json({ rows: all.filter(r => (!q.departmentId || r.departmentId === q.departmentId) && (!q.division || r.division === q.division)) });
  }
  if (p === '/bugs/access') return json({ isDeveloper: false, isLead: false, developers: [] });
  if (p === '/notices/unread-count') return json({ unread: 0 });
  if (p === '/chat/unread') return json({ total: 0, conversations: [] });
  return json({ code: 'NOT_FOUND', message: 'not faked' }, 404);
};
w.mount = (desk = true) => {
  w.__desk = desk;
  w.__profile = { id: 'u1', fullName: 'Accounts Asha', role: 'TEAM_MEMBER', email: 'x@example.com', department: { name: 'Accounts', slug: 'accounts' }, team: { name: 'Accounts', division: null } };
  createRoot(document.getElementById('root')!).render(<DepartmentProvider><GlobalSearchProvider userId="u1"><AccountsDashboard /></GlobalSearchProvider></DepartmentProvider>);
};
