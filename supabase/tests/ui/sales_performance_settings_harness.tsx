import React from 'react';
import { createRoot } from 'react-dom/client';
import { SalesPerformanceSettings } from '../../../src/components/sales-performance/SalesPerformanceSettings';
import './withAppFeedback';

// The Managing Director's Sales performance settings (stage 3; database functions of migration 20270618000100)
const w = window as any;
w.mountSettings = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><SalesPerformanceSettings /><p data-testid="after">after</p></div>);
