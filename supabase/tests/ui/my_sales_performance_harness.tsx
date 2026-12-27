import React from 'react';
import { createRoot } from 'react-dom/client';
import { MySalesPerformance } from '../../../src/components/sales-performance/MySalesPerformance';
import { SalesRolePending } from '../../../src/components/telecaller/SalesRolePending';
import './withAppFeedback';

// My performance (stage 5; database functions of migrations 20270619000100 and 20270629000100), and the page of a Sales role without a dashboard
const w = window as any;
const root = () => createRoot(document.getElementById('root')!);
w.mountMine = () => root().render(<div className="p-3 sm:p-4 max-w-6xl"><MySalesPerformance /><p data-testid="after">after</p></div>);
w.mountPending = (salesSubRole: string) => {
  w.__profile = { id: 'u1', fullName: 'Partner One', role: 'TEAM_MEMBER', salesSubRole, email: 'x@example.com' };
  root().render(<><SalesRolePending /><p data-testid="after">after</p></>);
};
