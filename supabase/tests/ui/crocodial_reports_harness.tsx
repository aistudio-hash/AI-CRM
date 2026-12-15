import React from 'react';
import { createRoot } from 'react-dom/client';
import { CrocodialTeamPanel } from '../../../src/components/crocodial/CrocodialTeamPanel';
import { HrCrocodialActivity } from '../../../src/components/crocodial/reports/HrCrocodialActivity';
import './withAppFeedback';

// the Operations Head's / Department Head's Crocodial dashboard (with Export PDF and Send to HR when the database says they may)
(window as any).mountHead = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><CrocodialTeamPanel /></div>);
// HR > Crocodial Activity
(window as any).mountHr = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><HrCrocodialActivity /></div>);
