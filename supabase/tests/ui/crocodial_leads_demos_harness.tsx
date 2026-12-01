import React from 'react';
import { createRoot } from 'react-dom/client';
import { CrocodialLeadsPage } from '../../../src/components/crocodial/CrocodialLeadsPage';
import { CrocodialDemoRequests } from '../../../src/components/crocodial/CrocodialDemoRequests';
import { CrocodialAdminPage } from '../../../src/components/crocodial/CrocodialAdminPage';
import './withAppFeedback';

(window as any).mount = (which: 'leads' | 'demos' | 'admin') => createRoot(document.getElementById('root')!).render(
  <div className="p-4 max-w-6xl">
    {which === 'leads' ? <CrocodialLeadsPage defaultScope="TEAM" /> : which === 'demos' ? <CrocodialDemoRequests /> : <CrocodialAdminPage />}
  </div>
);
