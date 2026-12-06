import React from 'react';
import { createRoot } from 'react-dom/client';
import WorkArrangements from '../../../src/components/attendance/WorkArrangements';
import './withAppFeedback';

(window as any).mount = (cfg: unknown) => {
  (window as any).__wa = cfg;
  createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-4xl"><WorkArrangements /></div>);
};
