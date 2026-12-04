import React from 'react';
import { createRoot } from 'react-dom/client';
import { CrocodialSection } from '../../../src/components/crocodial/CrocodialSection';
import './withAppFeedback';

// The "Crocodial" page every Sales and Support dashboard now has (design 2026-12-04, 5.5): it always says something.
(window as any).mount = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><CrocodialSection /></div>);
