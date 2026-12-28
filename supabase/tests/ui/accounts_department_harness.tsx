import React from 'react';
import { createRoot } from 'react-dom/client';
import { AccountsDepartmentPanel } from '../../../src/components/departments/accounts/AccountsDepartmentPanel';
import { CompanyOverview } from '../../../src/components/superadmin/CompanyOverview';
import './withAppFeedback';

// View A: Super Admin -> Overview.  View B: Super Admin -> Departments -> Accounts Department.
(window as any).mountBoth = () => {
  createRoot(document.getElementById('view-a')!).render(<CompanyOverview onOpenDepartment={() => undefined} />);
  createRoot(document.getElementById('view-b')!).render(<AccountsDepartmentPanel activeTab="dashboard" />);
};
(window as any).mountOnlinePayments = () => {
  createRoot(document.getElementById('view-b')!).render(<AccountsDepartmentPanel activeTab="online_payments" />);
};
(window as any).mountDepartmentOnly = () => {
  createRoot(document.getElementById('view-b')!).render(<AccountsDepartmentPanel activeTab="dashboard" />);
};
