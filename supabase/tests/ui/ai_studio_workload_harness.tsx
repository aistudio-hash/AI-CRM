import React from 'react';
import { createRoot } from 'react-dom/client';
import { WorkloadCard } from '../../../src/components/ai-studio/WorkloadCard';
import './withAppFeedback';

// Phase 4c: the workload card (the people, their load and deadlines, the window, the Managing Director's hours of a day)
(window as any).mountWorkload = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-4xl"><WorkloadCard /></div>);
