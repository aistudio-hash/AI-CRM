import React from 'react';
import { createRoot } from 'react-dom/client';
import { ReportList } from '../../../src/components/ai-studio/AiStudioReports';
import type { AiStudioPerson, AiStudioProject } from '../../../shared/contracts';
import './withAppFeedback';

// AI Studio > Reports as the Department Head and as a Team Lead read the lists: the period choices and the three PDF downloads
(window as any).mountReports = (view: 'team' | 'department', people: AiStudioPerson[], projects: AiStudioProject[]) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-5xl"><ReportList view={view} projects={projects} people={people} /></div>
);
