import React from 'react';
import { createRoot } from 'react-dom/client';
import { KnowledgeBase, TaskLearnings } from '../../../src/components/ai-studio/KnowledgeBase';
import type { AiStudioTaskDetail } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 10b: the Knowledge Base page, and the learnings of a done task as the task window shows them
(window as any).mountKb = () => createRoot(document.getElementById('root')!).render(<div className="p-2 sm:p-6 max-w-4xl"><KnowledgeBase /></div>);
(window as any).mountTask = (task: AiStudioTaskDetail) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-3xl"><TaskLearnings task={task} /></div>
);
