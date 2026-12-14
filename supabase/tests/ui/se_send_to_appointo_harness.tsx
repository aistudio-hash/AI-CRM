import React from 'react';
import { createRoot } from 'react-dom/client';
import { LeadsView } from '../../../src/components/team-member/pipeline/LeadsView';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';

(window as any).mount = (appointo: boolean) => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider><div className="px-4 py-5"><LeadsView counts={null} showInbound={false} appointo={appointo} onAdd={() => undefined} onEdit={() => undefined} /></div></AppFeedbackProvider>
);
