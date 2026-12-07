import React from 'react';
import { createRoot } from 'react-dom/client';
import { TaskTests } from '../../../src/components/ai-studio/TaskTests';
import { TestTemplatesCard } from '../../../src/components/ai-studio/TestTemplates';
import './withAppFeedback';

// Phase 5b: the test section of the task window, and the test templates card
(window as any).changed = 0;
(window as any).mountTests = (readOnly?: boolean) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4"><TaskTests taskId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" taskType="FEATURE" version={4} onChanged={() => { (window as any).changed += 1; }} readOnly={readOnly} /></div>
);
(window as any).mountTemplates = () => createRoot(document.getElementById('root')!).render(<div className="p-2 sm:p-4"><TestTemplatesCard /></div>);
