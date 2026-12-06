import React from 'react';
import { createRoot } from 'react-dom/client';
import { ProjectBoard } from '../../../src/components/ai-studio/ProjectBoard';
import './withAppFeedback';

// Phase 4b: a project's board
(window as any).mountBoard = () => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4"><ProjectBoard projectId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" /></div>
);
