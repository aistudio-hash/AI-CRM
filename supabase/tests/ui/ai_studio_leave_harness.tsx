import React from 'react';
import { createRoot } from 'react-dom/client';
import { AiStudioLeave } from '../../../src/components/ai-studio/AiStudioLeave';
import './withAppFeedback';

// AI Studio > Leave Management (the Super Admin, migration 20270508000200)
(window as any).mountLeave = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-7xl"><AiStudioLeave /></div>);
