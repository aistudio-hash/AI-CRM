import React from 'react';
import { createRoot } from 'react-dom/client';
import { CancelTaskForm, CancelledBanner } from '../../../src/components/ai-studio/TaskCancel';
import type { AiStudioTaskDetail } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 8a: the cancel form and the banner of a cancelled task, as the task window shows them
(window as any).mountCancel = (task: AiStudioTaskDetail) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-3xl">
    <CancelTaskForm task={task} onCancel={() => { (window as any).kept = ((window as any).kept ?? 0) + 1; }} onDone={() => { (window as any).done = ((window as any).done ?? 0) + 1; }} />
  </div>
);
(window as any).mountBanner = (task: AiStudioTaskDetail) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-3xl"><CancelledBanner task={task} onDone={() => { (window as any).done = ((window as any).done ?? 0) + 1; }} /></div>
);
