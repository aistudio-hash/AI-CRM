import React from 'react';
import { createRoot } from 'react-dom/client';
import { CommandCentre } from '../../../src/components/ai-studio/CommandCentre';
import { OPEN_AI_STUDIO_EVENT } from '../../../src/components/ai-studio/aiStudioEvents';
import './withAppFeedback';

// Phase 9a: the Managing Director's command centre; what an item asks to open is kept for the test
(window as any).opened = [];
window.addEventListener(OPEN_AI_STUDIO_EVENT, e => (window as any).opened.push((e as CustomEvent).detail));
(window as any).mountCentre = () => createRoot(document.getElementById('root')!).render(<div className="p-2 sm:p-6 max-w-6xl"><CommandCentre /></div>);
