import React from 'react';
import { createRoot } from 'react-dom/client';
import { TaskReview } from '../../../src/components/ai-studio/TaskReview';
import './withAppFeedback';

// Phase 5a: the code review section of the task window
(window as any).changed = 0;
(window as any).mountReview = (readOnly?: boolean) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4"><TaskReview taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" version={4} onChanged={() => { (window as any).changed += 1; }} readOnly={readOnly} /></div>
);
