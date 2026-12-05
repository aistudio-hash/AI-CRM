import React from 'react';
import { createRoot } from 'react-dom/client';
import { EmployeeReviews } from '../../../src/components/hr/reviews/EmployeeReviews';
import { ReviewOverlay } from '../../../src/components/hr/reviews/ReviewOverlay';
import './withAppFeedback';

// HR > Employee Confirmations / Internship Reviews (docs/hr-dashboard-upgrade.md; both HR only)
const w = window as any;
w.mountHr = (type: 'PROBATION' | 'INTERNSHIP') => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><EmployeeReviews type={type} /><ReviewOverlay /></div>);
