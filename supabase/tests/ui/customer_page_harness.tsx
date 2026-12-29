import React from 'react';
import { createRoot } from 'react-dom/client';
import { CustomerProfile } from '../../../src/components/support-member/CustomersPage';
import './withAppFeedback';

(window as any).mount = () => createRoot(document.getElementById('root')!).render(
  <div className="p-3 max-w-6xl">
    <CustomerProfile customerId="c1" tickets={{ tickets: [], reload: async () => undefined } as any} tasks={{ tasks: [], people: [] } as any} invoices={[]} people={[]} onBack={() => undefined} />
  </div>);
