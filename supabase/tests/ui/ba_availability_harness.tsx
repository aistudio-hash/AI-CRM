import React from 'react';
import { createRoot } from 'react-dom/client';
import { MyAvailabilityPage } from '../../../src/components/business-associate/MyAvailabilityPage';
import { DemoBoardPage } from '../../../src/components/business-associate/DemoBoardPage';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';

const nav: { page: string; target?: unknown }[] = [];
(window as any).nav = nav;
(window as any).mount = (which: 'availability' | 'board') => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider>
    <div className="px-4 py-5">
      {which === 'availability' ? <MyAvailabilityPage go={(page, target) => nav.push({ page, target })} /> : <DemoBoardPage go={(page, target) => nav.push({ page, target })} />}
    </div>
  </AppFeedbackProvider>
);
