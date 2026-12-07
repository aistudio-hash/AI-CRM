import React from 'react';
import { createRoot } from 'react-dom/client';
import { ProjectPlan } from '../../../src/components/ai-studio/ProjectPlan';
import { TaskPlan } from '../../../src/components/ai-studio/TaskPlan';
import './withAppFeedback';

// Phase 4a: a project's milestones and sprints, and a task's place in them (the task window's panel)
(window as any).mountPlan = () => createRoot(document.getElementById('root')!).render(
  <div className="p-4 max-w-5xl"><ProjectPlan projectId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" /></div>
);
(window as any).mountTaskPlan = (readOnly?: boolean) => createRoot(document.getElementById('root')!).render(
  <div className="p-4 max-w-2xl" data-testid="task-window"><TaskPlan taskId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" readOnly={readOnly} /></div>
);
