import React from 'react';
import { createRoot } from 'react-dom/client';
import { EmployeeTransfer } from '../../../src/components/superadmin/EmployeeTransfer';
import './withAppFeedback';

// Super Admin > Company > Employee transfer (migration 20270503000200)
(window as any).mountTransfer = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><EmployeeTransfer /></div>);
