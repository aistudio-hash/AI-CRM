import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LeadsView } from '../../../src/components/team-member/pipeline/LeadsView';
import { CrocodialCallsPanel } from '../../../src/components/crocodial/CrocodialCallsPanel';
import './withAppFeedback';

/** The real Leads list (with its advanced filters) and the Crocodial Calls panel; the browser test answers the CRM API (page.route). */
const w = window as any;
w.__profile = { id: 'u1', fullName: 'Sales Person', role: 'TEAM_MEMBER', departmentId: 'd1', teamId: 't1' };
let r: Root | null = null;
const root = () => { r?.unmount(); r = createRoot(document.getElementById('root')!); return r; };
w.mountList = () => root().render(<div className="p-3"><LeadsView counts={null} showInbound={false} onAdd={() => undefined} onEdit={() => undefined} /></div>);
/** "opens a lead and comes back": the list is unmounted, then mounted again */
const Away: React.FC = () => {
  const [away, setAway] = useState(false);
  return away ? <button type="button" onClick={() => setAway(false)}>Back to leads</button> : (
    <div className="p-3"><button type="button" onClick={() => setAway(true)}>Open a lead</button><LeadsView counts={null} showInbound={false} onAdd={() => undefined} onEdit={() => undefined} /></div>
  );
};
w.mountAway = () => root().render(<Away />);
w.mountCalls = () => root().render(<div className="p-3"><CrocodialCallsPanel from="2026-11-01" to="2026-11-30" people={[{ id: 'p1', name: 'Asha TC' }, { id: 'p2', name: 'Binu BA' }]} /></div>);
