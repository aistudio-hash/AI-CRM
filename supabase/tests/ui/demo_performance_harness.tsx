import React from 'react';
import { createRoot } from 'react-dom/client';
import { DemoPerformancePage } from '../../../src/components/demo-pipeline/DemoPerformancePage';

(window as any).mount = (gap: boolean) => createRoot(document.getElementById('root')!).render(<div className="px-4 py-5"><DemoPerformancePage showGap={gap} /></div>);
