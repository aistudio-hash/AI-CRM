import React from 'react';
import { createRoot } from 'react-dom/client';
import { MyPerformance } from '../../../src/components/ai-studio/MyPerformance';
import './withAppFeedback';

// Phase 8c: My Performance as an AI Studio Team Member opens it
(window as any).mountMine = () => createRoot(document.getElementById('root')!).render(<div className="p-2 sm:p-6 max-w-4xl"><MyPerformance /></div>);
