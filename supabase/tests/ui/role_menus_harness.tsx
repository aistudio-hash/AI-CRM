import React from 'react';
import { createRoot } from 'react-dom/client';
import { AccountsDashboard } from '../../../src/components/accounts/AccountsDashboard';
import { TechnicalSupportDashboard } from '../../../src/components/support/TechnicalSupportDashboard';
import { RecruiterDashboard } from '../../../src/components/hr-recruiter/RecruiterDashboard';
import { SuperAdminDashboard } from '../../../src/components/superadmin/SuperAdminDashboard';
import { TeamMemberDashboard } from '../../../src/components/team-member/TeamMemberDashboard';
import { TeamLeadDashboard } from '../../../src/components/team-lead/TeamLeadDashboard';
import { DepartmentProvider } from '../../../src/context/DepartmentContext';
import { GlobalSearchProvider } from '../../../src/components/search/GlobalSearch';
import './withAppFeedback';

/**
 * The real dashboards of project 4's remaining role menus (docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md) with the API
 * answered in the page (everything a page asks gets "not found" unless faked below) and sign-in stubbed (ba_nav_stubs.tsx reads
 * window.__profile). window.__calls records every API path.
 */
const w = window as any;
w.__calls = [];
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 300 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const p = url.pathname.replace('/api/v1', '');
  w.__calls.push(p);
  if (p === '/bugs/access') return json({ isDeveloper: false, isLead: false, developers: [] });
  if (p === '/notices/unread-count') return json({ unread: 0 });
  if (p === '/chat/unread') return json({ total: 0, conversations: [] });
  return json({ code: 'NOT_FOUND', message: 'not faked' }, 404);
};
const DASHBOARDS: Record<string, { profile: Record<string, unknown>; render: () => React.ReactNode }> = {
  accounts: {
    profile: { role: 'TEAM_MEMBER', department: { name: 'Accounts', slug: 'accounts' }, team: { name: 'Accounts', division: 'GENERAL' } },
    render: () => <AccountsDashboard />
  },
  consultant: {
    profile: { role: 'TEAM_MEMBER', department: { name: 'Wabastore', slug: 'wabastore' }, team: { name: 'Support', division: 'SUPPORT' } },
    render: () => <TechnicalSupportDashboard />
  },
  verifier: {
    profile: { role: 'TEAM_MEMBER', department: { name: 'Wabastore', slug: 'wabastore' }, team: { name: 'Support', division: 'SUPPORT' } },
    render: () => <TechnicalSupportDashboard mode="verifier" />
  },
  recruiter: {
    profile: { role: 'TEAM_MEMBER', department: { name: 'HR', slug: 'hr' }, team: { name: 'HR', division: 'GENERAL' } },
    render: () => <RecruiterDashboard />
  },
  'super-admin': {
    profile: { role: 'SUPER_ADMIN', department: null, team: null },
    render: () => <SuperAdminDashboard />
  },
  'general-member': {
    profile: { role: 'TEAM_MEMBER', department: { name: 'Amuwa', slug: 'amuwa' }, team: { name: 'General', division: 'GENERAL' } },
    render: () => <TeamMemberDashboard currentUserId="u1" userName="Test Person" />
  },
  'general-lead': {
    profile: { role: 'TEAM_HEAD', department: { name: 'Amuwa', slug: 'amuwa' }, team: { name: 'General', division: 'GENERAL' } },
    render: () => <TeamLeadDashboard userName="Test Lead" />
  }
};
w.mount = (which: string) => {
  const d = DASHBOARDS[which];
  w.__profile = { id: 'u1', fullName: 'Test Person', email: 'x@example.com', ...d.profile };
  createRoot(document.getElementById('root')!).render(<DepartmentProvider><GlobalSearchProvider userId="u1">{d.render()}</GlobalSearchProvider></DepartmentProvider>);
};
