import React from 'react';
import { createRoot } from 'react-dom/client';
import { AssignedLeadsPage } from '../../../src/components/business-associate/AssignedLeadsPage';
import { MyDemosPage } from '../../../src/components/demo-pipeline/MyDemosPage';
import { DemoGoogleBanner, useMyGoogleCalendar } from '../../../src/components/demo-pipeline/DemoMeetLink';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';
import { OPEN_MEETING_EVENT } from '../../../src/components/meetings/meetingEvents';

const opened: string[] = [];
(window as any).opened = opened;
window.addEventListener(OPEN_MEETING_EVENT, () => opened.push('meetings'));

const Banner: React.FC = () => <DemoGoogleBanner google={useMyGoogleCalendar()} />;
(window as any).mount = (who: 'ba' | 'telecaller') => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider>
    <div className="px-4 py-5">
      {who === 'ba' ? <><Banner /><AssignedLeadsPage mode="demos" go={() => undefined} /></> : <MyDemosPage />}
    </div>
  </AppFeedbackProvider>
);
