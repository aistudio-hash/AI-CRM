import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarClock, ClipboardList, Headphones, Home, MapPinned, PhoneCall, Target } from 'lucide-react';
import { DashboardShell, type ShellNavGroup } from '../../../src/components/layout/shell';
import { MobileNav } from '../../../src/components/layout/MobileBottomNav';
import { BOTTOM_BAR_PREFERENCES } from '../../../src/components/layout/mobileNav';
import { TeamMemberLayout, type TeamMemberNav } from '../../../src/components/team-member/TeamMemberLayout';
import './withAppFeedback';

/**
 * The phone bottom bar and the More sheet: alone (the component), inside the real dashboard shell (a Telecaller's menu, with the shell's
 * Attendance / Meetings / Notice Board / Wallet), and in the Sales Team Member layout. The CRM API is answered in the page with "not found",
 * which the shell's side features already treat as "nothing to show".
 */
const w = window as any;
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes('/api/v1/')) return realFetch(input, init);
  return new Response(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Not found.' } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
};

const GROUPS: ShellNavGroup[] = [
  { items: [{ id: 'home', label: 'Home', icon: Home }] },
  { label: 'Sales', items: [
    { id: 'leads', label: 'Leads', icon: Target },
    { id: 'demos', label: 'My Demos', icon: CalendarClock },
    { id: 'fv', label: 'Field Visit', icon: MapPinned, children: [{ id: 'fv-add', label: 'Add Lead' }, { id: 'fv-mine', label: 'My Field Visits' }] },
    { id: 'call-performance', label: 'My Call Performance', icon: Headphones },
    { id: 'crocodial-section', label: 'Crocodial', icon: PhoneCall }
  ] },
  { label: 'Work', items: [{ id: 'tasks', label: 'Tasks', icon: ClipboardList }] }
];

const Page: React.FC<{ page: string }> = ({ page }) => (
  <div>
    <p data-testid="current-page">{page}</p>
    {Array.from({ length: 60 }, (_, i) => <p key={i} className="py-2">Row {i + 1}</p>)}
    <button type="button" data-testid="page-end">Last button on the page</button>
  </div>
);

const Alone: React.FC = () => {
  const [page, setPage] = useState('home');
  return (
    // the shell reserves the bar's height itself; alone, the page does it (inline: Tailwind does not scan the tests)
    <div className="min-h-screen" style={{ paddingBottom: 96 }}>
      <Page page={page} />
      <MobileNav groups={GROUPS} active={page} onSelect={setPage} preferred={BOTTOM_BAR_PREFERENCES.TELECALLER} />
    </div>
  );
};

const InShell: React.FC = () => {
  const [page, setPage] = useState('home');
  return (
    <DashboardShell title="Amuwa" subtitle="Telecaller" ariaLabel="Telecaller dashboard" groups={GROUPS} active={page} onSelect={setPage}
      user={{ name: 'Priya Caller', role: 'Telecaller' }} onSignOut={() => undefined} bottomBar={BOTTOM_BAR_PREFERENCES.TELECALLER}>
      <Page page={page} />
    </DashboardShell>
  );
};

// the Sales Team Member layout (its own menu code): the same bar, from its own menu
const Member: React.FC = () => {
  const [page, setPage] = useState<TeamMemberNav>('home');
  return <TeamMemberLayout activeNav={page} onSelectNav={setPage}><Page page={page} /></TeamMemberLayout>;
};

let root: ReturnType<typeof createRoot> | null = null;
w.mount = (which: 'alone' | 'shell' | 'member') => {
  root = createRoot(document.getElementById('root')!);
  root.render(which === 'alone' ? <Alone /> : which === 'shell' ? <InShell /> : <Member />);
};
