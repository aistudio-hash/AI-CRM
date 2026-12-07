import React from 'react';
import { createRoot } from 'react-dom/client';
import { ProjectReleases } from '../../../src/components/ai-studio/ProjectReleases';
import './withAppFeedback';

// Phase 6a: a project's releases (opened from the project card)
(window as any).mountReleases = () => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-4"><ProjectReleases projectId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" onClose={() => {}} /></div>
);
