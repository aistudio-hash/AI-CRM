import React from 'react';
import { createRoot } from 'react-dom/client';
import { AiStudioDashboard } from '../../../src/components/ai-studio/AiStudioDashboard';
import { AiStudioWorkspace } from '../../../src/components/ai-studio/AiStudioWorkspace';
import { DepartmentProvider } from '../../../src/context/DepartmentContext';
import { GlobalSearchProvider } from '../../../src/components/search/GlobalSearch';
import './withAppFeedback';

/**
 * AI Studio Phase 11: the real AI Studio dashboards of each role (Department Head, Team Lead, Team Member, and the Managing Director's
 * workspace), every page of their menus, at every screen width of the plan (§28). Sign-in is stubbed (ba_nav_stubs.tsx reads window.__profile);
 * a few lists answer empty, everything else "not found", so a page shows its empty or error state: what is measured is the shell, the menus,
 * the page titles, the forms' and lists' frames and the error banners at each width, not the layout of full data (each page's own browser test).
 */
const w = window as any;
w.__calls = [];
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 300 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const page = { total: 0, offset: 0, items: [], nextOffset: null };
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const p = url.pathname.replace('/api/v1', '');
  w.__calls.push(p);
  if (p === '/bugs/access') return json({ isDeveloper: false, isLead: false, developers: [] });
  if (p === '/notices/unread-count') return json({ unread: 0 });
  if (p === '/chat/unread') return json({ total: 0, conversations: [] });
  if (p === '/ai-studio/projects') return json([]);
  if (p === '/ai-studio/deadlines') return json({ serverNow: new Date().toISOString(), items: [] });
  if (p === '/ai-studio/knowledge/links' || p === '/ai-studio/knowledge/learnings') return json(page);
  return json({ code: 'NOT_FOUND', message: 'not faked' }, 404);
};
const PROFILE = (role: string) => ({ id: 'u0000000-0000-4000-8000-000000000001', fullName: 'Asha Rao', email: 'asha@example.com', role, status: 'ACTIVE',
  department: { name: 'AI Studio', slug: 'ai-studio' }, team: { name: 'AI Studio Team', division: 'GENERAL' } });
let root: ReturnType<typeof createRoot> | null = null;
w.mountAiStudio = (who: 'HEAD' | 'LEAD' | 'MEMBER' | 'MD', pageId: string) => {
  const role = who === 'HEAD' ? 'DEPARTMENT_HEAD' : who === 'LEAD' ? 'TEAM_HEAD' : who === 'MEMBER' ? 'TEAM_MEMBER' : 'SUPER_ADMIN';
  w.__profile = PROFILE(role);
  const id = w.__profile.id;
  if (who === 'MD') localStorage.setItem(`amuwa.page.${id}.ai-studio-workspace`, pageId);
  else history.replaceState(null, '', pageId === 'overview' ? `/ai-studio/dashboard/${id}` : `/ai-studio/dashboard/${id}/${pageId}`);
  root?.unmount();
  root = createRoot(document.getElementById('root')!);
  root.render(
    <DepartmentProvider><GlobalSearchProvider userId={id}>
      {who === 'MD' ? <AiStudioWorkspace onExit={() => undefined} /> : <AiStudioDashboard />}
    </GlobalSearchProvider></DepartmentProvider>
  );
};
