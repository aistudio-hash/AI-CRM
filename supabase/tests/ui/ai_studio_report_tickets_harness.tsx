import React from 'react';
import { createRoot } from 'react-dom/client';
import { DailyReportForm } from '../../../src/components/ai-studio/DailyReportForm';
import { TicketWork } from '../../../src/components/ai-studio/ReportWork';
import type { AiStudioReportTickets } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 7c: the daily report form with ticket work of the day, and the ticket work as a developer and as anyone else reads it
(window as any).mountForm = () => createRoot(document.getElementById('root')!).render(
  <div className="p-3 sm:p-6 max-w-5xl"><DailyReportForm onDone={r => { (window as any).done = r; }} /></div>
);
(window as any).mountTickets = (t: AiStudioReportTickets) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4"><TicketWork t={t} /></div>
);
