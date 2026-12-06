import React from 'react';
import { createRoot } from 'react-dom/client';
import { TeamCustomers } from '../../../src/components/team-lead/TeamCustomers';
import './withAppFeedback';

// Sales Team Lead > Team Customers, with the Assign Lead dropdown (Assign to Myself first, 20270416000200)
(window as any).mount = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-5xl"><TeamCustomers /></div>);
