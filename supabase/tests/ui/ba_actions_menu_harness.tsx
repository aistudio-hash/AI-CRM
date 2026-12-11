import React from 'react';
import { createRoot } from 'react-dom/client';
import { AssignedLeadsPage } from '../../../src/components/business-associate/AssignedLeadsPage';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';

const nav: { page: string; target?: unknown }[] = [];
(window as any).nav = nav;
(window as any).mount = () => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider>
    <div className="px-4 py-5"><AssignedLeadsPage mode="demos" go={(page, target) => nav.push({ page, target })} /></div>
  </AppFeedbackProvider>
);
