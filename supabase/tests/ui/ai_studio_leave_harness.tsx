import React from 'react';
import { createRoot } from 'react-dom/client';
import { AiStudioLeave } from '../../../src/components/ai-studio/AiStudioLeave';
import './withAppFeedback';

// AI Studio > Leave Management (the Super Admin, migration 20270508000200)
(window as any).mountLeave = () => createRoot(document.getElementById('root')!).render(
  // The CRM shell: a 256px sidebar and a padded main column, so the width the page really gets is tested.
  <div className="flex"><aside className="hidden lg:block w-64 shrink-0" /><main className="min-w-0 flex-1 p-4 lg:p-6"><AiStudioLeave /></main></div>);
