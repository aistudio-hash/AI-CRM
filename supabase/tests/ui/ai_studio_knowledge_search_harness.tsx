import React from 'react';
import { createRoot } from 'react-dom/client';
import { KnowledgeBase } from '../../../src/components/ai-studio/KnowledgeBase';
import { OPEN_AI_STUDIO_EVENT } from '../../../src/components/ai-studio/aiStudioEvents';
import { KIND, openSearchRecord } from '../../../src/components/search/CommandPalette';
import './withAppFeedback';

// Phase 10c: a knowledge base result of the CRM's search, opened as the palette opens it, then the Knowledge Base page as the dashboard shows it
(window as any).opened = [];
window.addEventListener(OPEN_AI_STUDIO_EVENT, e => (window as any).opened.push((e as CustomEvent).detail));
(window as any).kinds = () => ({ doc: KIND.ai_studio_doc.label, learning: KIND.ai_studio_learning.label });
(window as any).openFound = (type: 'ai_studio_doc' | 'ai_studio_learning', id: string) => {
  openSearchRecord(type, id);
  createRoot(document.getElementById('root')!).render(<div className="p-2 sm:p-6 max-w-4xl"><KnowledgeBase /></div>);
};
(window as any).mountKb = () => createRoot(document.getElementById('root')!).render(<div className="p-2 sm:p-6 max-w-4xl"><KnowledgeBase /></div>);
