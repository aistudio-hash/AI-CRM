import React from 'react';
import { createRoot } from 'react-dom/client';
import { LeadInterestPitchSection } from '../../../src/components/team-member/pipeline/LeadInterestPitch';
import './withAppFeedback';

// The lead page's "Customer interest" and "Sales pitch" sections (migration 20270528000100)
(window as any).mountInterest = (customerId: string) =>
  createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-3xl space-y-4"><LeadInterestPitchSection customerId={customerId} /></div>);
