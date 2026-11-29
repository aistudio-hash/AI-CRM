import React from 'react';
import { createRoot } from 'react-dom/client';
import { BookDemo } from '../../../src/components/demo-pipeline/BookDemo';
import { MyDemosPage } from '../../../src/components/demo-pipeline/MyDemosPage';

(window as any).mount = (which: 'book' | 'mine') => createRoot(document.getElementById('root')!).render(
  <div className="px-4 py-5">{which === 'book' ? <BookDemo lead={{ id: 'lead-1', name: 'Gupta Sweets' }} /> : <MyDemosPage />}</div>
);
