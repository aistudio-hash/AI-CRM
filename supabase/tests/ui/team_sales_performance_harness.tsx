import React from 'react';
import { createRoot } from 'react-dom/client';
import { TeamSalesPerformance } from '../../../src/components/sales-performance/TeamSalesPerformance';
import { openSalesReport } from '../../../src/components/sales-performance/salesReportEvents';
import './withAppFeedback';

// The managers' Sales performance screen (stage 6; database functions of migrations 20270629000100 and 20270630000100)
(window as any).mountTeam = () => createRoot(document.getElementById('root')!).render(<div className="p-3 sm:p-4 max-w-7xl"><TeamSalesPerformance /><p data-testid="after">after</p></div>);
// the notice of a weekly or monthly report sent to HR (20270704000100)
(window as any).openSalesReport = openSalesReport;
