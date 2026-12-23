import React from 'react';
import { createRoot } from 'react-dom/client';
import { LeadStageSection } from '../../../src/components/team-member/pipeline/LeadStage';
import './withAppFeedback';

// The lead page's "Sales stage" section (migration 20270529000100)
(window as any).mountStage = (customerId: string) =>
  createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-3xl space-y-4"><LeadStageSection customerId={customerId} /></div>);
