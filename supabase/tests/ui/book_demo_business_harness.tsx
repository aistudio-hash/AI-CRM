import React from 'react';
import { createRoot } from 'react-dom/client';
import { BookDemoDialog } from '../../../src/components/demo-pipeline/BookDemo';

(window as any).mount = (leadId: string, assign: boolean) => createRoot(document.getElementById('root')!).render(
  <div className="px-4 py-5"><BookDemoDialog leadId={leadId} onClose={() => undefined} assign={assign ? { remarks: null, department: 'Sales' } : undefined} /></div>
);
