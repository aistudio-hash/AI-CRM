import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { OhDepartmentLeads, OhMyLeads } from '../../../src/components/sales-head/OhLeadsPage';
import './withAppFeedback';

/** The Sales Operations Head's lead pages with the employee filter; the browser test answers the CRM API (page.route). */
const w = window as any;
w.__profile = { id: 'oh1', fullName: 'Operations Head', role: 'DEPARTMENT_HEAD', departmentId: 'd1', teamId: null, isOperationsHead: true };
let r: Root | null = null;
const root = () => { r?.unmount(); r = createRoot(document.getElementById('root')!); return r; };
const go = () => undefined;
w.mountDepartmentLeads = () => root().render(<div className="p-3"><OhDepartmentLeads go={go} /></div>);
const MyLeads: React.FC = () => {
  const [n, setN] = useState(0);
  return <div className="p-3"><OhMyLeads section="leads" counts={null} resetKey={n} onNavigate={() => setN(x => x + 1)} go={go} /></div>;
};
w.mountMyLeads = () => root().render(<MyLeads />);
