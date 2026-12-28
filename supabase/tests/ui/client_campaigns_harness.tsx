import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClientActivityManager } from '../../../src/components/client-portal/ClientActivityManager';
import './withAppFeedback';

(window as any).mount = () => createRoot(document.getElementById('root')!).render(<div className="p-3 max-w-6xl"><ClientActivityManager /></div>);
