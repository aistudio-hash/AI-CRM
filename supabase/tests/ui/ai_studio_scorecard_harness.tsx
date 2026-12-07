import React from 'react';
import { createRoot } from 'react-dom/client';
import { PerformanceWithScorecard } from '../../../src/components/ai-studio/ScorecardDraft';
import type { AiStudioRole } from '../../../shared/contracts';
import './withAppFeedback';

// Phase 8b: the performance page with the draft scorecard tab, as a Team Lead, the Department Head and the Managing Director open it
(window as any).mountScorecard = (role: AiStudioRole) => createRoot(document.getElementById('root')!).render(
  <div className="p-2 sm:p-6 max-w-6xl"><PerformanceWithScorecard role={role}><p data-testid="records">The performance records</p></PerformanceWithScorecard></div>
);
