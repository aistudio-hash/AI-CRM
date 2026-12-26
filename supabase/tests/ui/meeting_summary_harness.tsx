import React from 'react';
import { createRoot } from 'react-dom/client';
import { MeetingSummaryPage } from '../../../src/components/business-associate/MeetingSummaryPage';
import './withAppFeedback';

(window as any).mount = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><MeetingSummaryPage /></div>);
