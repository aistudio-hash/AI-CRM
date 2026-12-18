import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Home, MessageSquare } from 'lucide-react';
import { DashboardShell } from '../../../src/components/layout/shell';
import './withAppFeedback';

/** The real dashboard shell the way most dashboards use it: `flush` while the Chat page is open. An overlay (Meetings) opened from the
 *  sidebar must not inherit that: the API answers only what the shell asks, everything else is 404. */
const w = window as any;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 300 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const p = url.pathname.replace('/api/v1', '');
  if (p === '/bugs/access') return json({ isDeveloper: false, isLead: false, developers: [] });
  if (p === '/notices/unread-count') return json({ unread: 0 });
  return json({ code: 'NOT_FOUND', message: 'not faked' }, 404);
};
w.__profile = { id: '00000000-0000-4000-8000-0000000000e1', fullName: 'Priya Member', role: 'TEAM_MEMBER' };

const Dash: React.FC = () => {
  const [page, setPage] = useState('chat');
  return (
    <DashboardShell title="Amuwa" ariaLabel="Test dashboard" flush={page === 'chat'} reminders={false}
      groups={[{ items: [{ id: 'chat', label: 'Chat', icon: MessageSquare }, { id: 'home', label: 'Home', icon: Home }] }]}
      active={page} onSelect={setPage} user={{ name: 'Priya Member', role: 'Employee' }} onSignOut={() => undefined}>
      <p data-testid="current">{page}</p>
    </DashboardShell>
  );
};
w.mount = () => createRoot(document.getElementById('root')!).render(<Dash />);
