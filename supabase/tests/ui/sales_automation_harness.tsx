import React from 'react';
import { createRoot } from 'react-dom/client';
import { SalesAutomationIntegrations } from '../../../src/components/superadmin/SalesAutomationIntegrations';
import './withAppFeedback';

// Super Admin > Automations > Sales API (migration 20270518000100)
(window as any).mountSalesApi = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><SalesAutomationIntegrations /></div>);
