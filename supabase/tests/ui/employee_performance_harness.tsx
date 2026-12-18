import React from 'react';
import { createRoot } from 'react-dom/client';
import { HrEmployeePerformance } from '../../../src/components/crocodial/reports/HrEmployeePerformance';
import './withAppFeedback';

// HR > Employee Performance
(window as any).mountHr = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><HrEmployeePerformance /></div>);
