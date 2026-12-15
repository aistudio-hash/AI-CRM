import React from 'react';
import { createRoot } from 'react-dom/client';
import { TalentPool } from '../../../src/components/hr-recruiter/TalentPool';
import './withAppFeedback';

/** HR's Talent Pool page in the Recruiter portal. */
(window as any).mountTalent = () => createRoot(document.getElementById('root')!).render(<div className="p-3"><TalentPool /></div>);
