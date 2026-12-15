import React from 'react';
import { createRoot } from 'react-dom/client';
import { SupportMapping } from '../../../src/components/superadmin/SupportMapping';
import './withAppFeedback';

// Super Admin > Company > Support mapping (migration 20270501000500)
(window as any).mountMapping = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><SupportMapping /></div>);
