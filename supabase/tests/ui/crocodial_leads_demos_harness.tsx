import React from 'react';
import { createRoot } from 'react-dom/client';
import { CrocodialLeadsPage } from '../../../src/components/crocodial/CrocodialLeadsPage';
import { CrocodialAdminPage } from '../../../src/components/crocodial/CrocodialAdminPage';
import './withAppFeedback';

(window as any).mount = (which: 'leads' | 'admin') => createRoot(document.getElementById('root')!).render(
  <div className="p-4 max-w-6xl">
    {which === 'leads' ? <CrocodialLeadsPage defaultScope="TEAM" /> : <CrocodialAdminPage />}
  </div>
);
