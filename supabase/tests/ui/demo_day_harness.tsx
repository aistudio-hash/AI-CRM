import React from 'react';
import { createRoot } from 'react-dom/client';
import { DemoDayPanel } from '../../../src/components/demo-pipeline/DemoDayPanel';
import './withAppFeedback';

(window as any).mount = () => createRoot(document.getElementById('root')!).render(<div className="px-4 py-5"><DemoDayPanel /></div>);
