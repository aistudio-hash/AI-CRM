import React from 'react';
import { createRoot } from 'react-dom/client';
import { DemoSchedulePage } from '../../../src/components/business-associate/DemoSchedulePage';
import './withAppFeedback';

/** The Business Associate's Demo Schedule with automatic bookings waiting for confirmation (20270423000100); the API is the test's server. */
(window as any).mountDemos = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><DemoSchedulePage go={() => undefined} /></div>);
