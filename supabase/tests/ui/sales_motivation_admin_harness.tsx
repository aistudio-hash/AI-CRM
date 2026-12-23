import React from 'react';
import { createRoot } from 'react-dom/client';
import { SalesMotivationBoard } from '../../../src/components/sales-motivation/SalesMotivationBoard';
import { SalesMotivationSettings } from '../../../src/components/sales-motivation/SalesMotivationSettings';
import './withAppFeedback';

// The Sales Motivation leaderboard and the Super Admin's settings (migration 20270612000100)
const w = window as any;
w.mountBoard = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><SalesMotivationBoard /><p data-testid="after">after</p></div>);
w.mountSettings = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-5xl"><SalesMotivationSettings /><p data-testid="after">after</p></div>);
