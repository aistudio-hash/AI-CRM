import React from 'react';
import { createRoot } from 'react-dom/client';
import { WorkSummaries } from '../../../src/components/ai-studio/WorkSummaries';
import type { AiStudioPerson, AiStudioProject, AiStudioRole } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 7d: the work summaries as a Team Member, a Team Lead and the Department Head read them
(window as any).mountSummaries = (role: AiStudioRole, people: AiStudioPerson[], projects: AiStudioProject[]) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-5xl"><WorkSummaries role={role} people={people} projects={projects} /></div>
);
