import React from 'react';
import { createRoot } from 'react-dom/client';
import { TaskSignoff } from '../../../src/components/ai-studio/TaskSignoff';
import './withAppFeedback';

// Phase 5d: the sign-off section of the task window (the QA decision, the completion, the definition of done)
(window as any).changed = 0;
(window as any).mountSignoff = (readOnly?: boolean) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4"><TaskSignoff taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" version={7} onChanged={() => { (window as any).changed += 1; }} readOnly={readOnly} /></div>
);
