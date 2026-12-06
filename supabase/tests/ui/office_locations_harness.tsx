import React from 'react';
import { createRoot } from 'react-dom/client';
import OfficeLocations from '../../../src/components/attendance/OfficeLocations';
import './withAppFeedback';

(window as any).mount = (cfg: unknown) => {
  (window as any).__office = cfg;
  createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-4xl"><OfficeLocations /></div>);
};
