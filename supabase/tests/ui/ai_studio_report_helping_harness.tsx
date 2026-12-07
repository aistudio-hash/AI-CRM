import React from 'react';
import { createRoot } from 'react-dom/client';
import { DailyReportForm } from '../../../src/components/ai-studio/DailyReportForm';
import { ReportWorkView, WorkSummary } from '../../../src/components/ai-studio/ReportWork';
import type { AiStudioReportWorkSummary, AiStudioReportWorkTask } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 7b: the daily report form offering a task of someone else the person worked on, and a submitted report's work with it
(window as any).mountForm = () => createRoot(document.getElementById('root')!).render(
  <div className="p-3 sm:p-6 max-w-5xl"><DailyReportForm onDone={() => undefined} /></div>
);
(window as any).mountWork = (work: AiStudioReportWorkTask[], summary: AiStudioReportWorkSummary) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4 space-y-3"><WorkSummary s={summary} /><ReportWorkView work={work} frozen /></div>
);
