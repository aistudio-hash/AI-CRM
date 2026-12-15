import React from 'react';
import { createRoot } from 'react-dom/client';
import { DemoMessages, DemoWhatsAppSettingsPage } from '../../../src/components/demo-pipeline/DemoWhatsApp';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';

(window as any).mount = (what: 'ba' | 'telecaller' | 'settings', demoId = 'd-1') => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider>
    <div className="p-4">{what === 'settings' ? <DemoWhatsAppSettingsPage /> : <DemoMessages demoId={demoId} viewer={what} />}</div>
  </AppFeedbackProvider>
);
