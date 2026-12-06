import React from 'react';
import { createRoot } from 'react-dom/client';
import { HeldHandoversPanel } from '../../../src/components/business-associate/HeldHandoversPanel';
import './withAppFeedback';

const w = window as any;
// the panel as a Department Head (default) or a Team Lead sees it
w.mountHeld = (teamLead = false) => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-5xl"><HeldHandoversPanel teamLead={teamLead} /></div>);
