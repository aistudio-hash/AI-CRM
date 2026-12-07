import React from 'react';
import { createRoot } from 'react-dom/client';
import { ReportWorkView, WorkSummary } from '../../../src/components/ai-studio/ReportWork';
import type { AiStudioReportWorkSummary, AiStudioReportWorkTask } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 7a: the work of a daily report with every kind of entry (as the report form, the Team Lead and the Department Head see it)
(window as any).mountWork = (work: AiStudioReportWorkTask[], summary: AiStudioReportWorkSummary) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4 space-y-3"><WorkSummary s={summary} /><ReportWorkView work={work} frozen /></div>
);
