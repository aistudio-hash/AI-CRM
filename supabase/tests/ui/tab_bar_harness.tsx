import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarClock, CheckSquare, Home, PhoneCall, Target } from 'lucide-react';
import { DashboardShell } from '../../../src/components/layout/shell';
import { WorkspaceTabs } from '../../../src/components/layout/WorkspaceTabs';
import './withAppFeedback';

/** The real dashboard shell with a phone tab bar, a long list, a form and a dialog; the API answers only what the shell asks. */
const w = window as any;
w.__selected = [];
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

const TABS = [
  { id: 'home', label: 'Home', icon: Home }, { id: 'pipeline', label: 'Leads', icon: Target }, { id: 'demos', label: 'Demos', icon: CalendarClock },
  { id: 'crocodial', label: 'Crocodial', icon: PhoneCall }, { id: 'my-tasks', label: 'Tasks', icon: CheckSquare }
];
const Dash: React.FC<{ withBar: boolean }> = ({ withBar }) => {
  const [page, setPage] = useState('home');
  const [dialog, setDialog] = useState(false);
  const [tab, setTab] = useState('a');
  const select = (id: string) => { w.__selected.push(id); setPage(id); };
  return (
    <DashboardShell title="Amuwa" ariaLabel="Test dashboard" groups={[{ items: TABS.map(t => ({ id: t.id, label: t.label, icon: t.icon })) }]} active={page} onSelect={select}
      user={{ name: 'Priya Member', role: 'Employee' }} onSignOut={() => undefined} reminders={false}
      mobileTabs={withBar ? TABS.map(t => ({ ...t, active: t.id === page })) : undefined}>
      <p data-testid="current">{page}</p>
      <WorkspaceTabs label="Demos" active={tab} onSelect={id => { w.__selected.push(`tab:${id}`); setTab(id); }}
        tabs={[{ id: 'a', label: 'To schedule' }, { id: 'b', label: 'Scheduled' }, { id: 'c', label: 'Done' }, { id: 'd', label: 'All handovers' }]} />
      <form onSubmit={e => e.preventDefault()} className="my-4 space-y-2">
        <label className="block">Name <input id="name" className="border" /></label>
        <button type="submit" id="save">Save</button>
      </form>
      <button type="button" onClick={() => setDialog(true)}>Open dialog</button>
      <ul>{Array.from({ length: 40 }, (_, i) => <li key={i} data-testid={i === 39 ? 'last-row' : undefined} className="py-2 border-b">Row {i + 1}</li>)}</ul>
      {dialog && (
        <div role="dialog" aria-modal="true" aria-label="A dialog" className="fixed inset-0 z-[80] bg-white p-4">
          <button type="button" onClick={() => setDialog(false)}>Close dialog</button>
        </div>
      )}
    </DashboardShell>
  );
};
w.mount = (withBar = true) => createRoot(document.getElementById('root')!).render(<Dash withBar={withBar} />);
