import React from 'react';
import { createRoot } from 'react-dom/client';
import { HandoverDetails, TaskHandover } from '../../../src/components/ai-studio/TaskHandover';
import type { AiStudioTaskDetail } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 10a: the prompt and the handover of the task window, and a handover as the history shows it
(window as any).mountHandover = (task: AiStudioTaskDetail) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-3xl">
    <TaskHandover task={task} onChanged={() => { (window as any).changed = ((window as any).changed ?? 0) + 1; }} />
  </div>
);
(window as any).mountDetails = (details: Record<string, unknown>) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-3xl"><HandoverDetails details={details} /></div>
);
