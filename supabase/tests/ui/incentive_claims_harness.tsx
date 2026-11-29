import React from 'react';
import { createRoot } from 'react-dom/client';
import { IncentiveSetup } from '../../../src/components/income/IncentiveSetup';
import { ClaimIncentive } from '../../../src/components/wallet/ClaimIncentive';
import './withAppFeedback';

(window as any).mount = (role: string, side?: 'SALES' | 'SUPPORT') => {
  (window as any).__role = role;
  createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-5xl"><IncentiveSetup side={side} /></div>);
};

(window as any).mountClaim = () => {
  (window as any).__role = 'member';
  createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-3xl"><ClaimIncentive /></div>);
};
