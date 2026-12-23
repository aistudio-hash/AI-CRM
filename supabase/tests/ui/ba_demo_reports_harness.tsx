import React from 'react';
import { createRoot } from 'react-dom/client';
import { HrBaDemoReports } from '../../../src/components/hr/HrBaDemoReports';
import { BaDailyDemoReport } from '../../../src/components/reports/BaDailyDemoReport';
import './withAppFeedback';

const w = window as any;
const show = (el: React.ReactNode) => createRoot(document.getElementById('root')!).render(<div className="p-4 sm:p-6 max-w-6xl mx-auto">{el}</div>);
w.mountBa = () => show(<BaDailyDemoReport />);
w.mountHr = () => show(<HrBaDemoReports />);
