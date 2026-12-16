import React from 'react';
import { createRoot } from 'react-dom/client';
import { HrDailyReports } from '../../../src/components/hr/HrDailyReports';
import { HrSyncAll } from '../../../src/components/crocodial/reports/HrSyncAll';
import './withAppFeedback';

(window as any).completed = 0;
// HR > Daily Reports > Sales / Support
(window as any).mountDaily = (division: 'SALES' | 'SUPPORT') => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><HrDailyReports division={division} /></div>);
// HR > Crocodial Activity > Sync All Employee Data
(window as any).mountSync = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><HrSyncAll lastSyncAt={null} onCompleted={() => { (window as any).completed++; }} /></div>);
