import React from 'react';
import { createRoot } from 'react-dom/client';
import { ResearchWorkspacePage } from '../../../src/components/business-associate/ResearchWorkspacePage';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';

const nav: { page: string; target?: unknown }[] = [];
(window as any).nav = nav;
(window as any).mount = (contactId: string) => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider>
    <div className="px-4 py-5"><ResearchWorkspacePage go={(page, target) => nav.push({ page, target })} initialContactId={contactId} /></div>
  </AppFeedbackProvider>
);
