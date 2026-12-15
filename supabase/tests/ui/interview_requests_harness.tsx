import React from 'react';
import { createRoot } from 'react-dom/client';
import { Interviews } from '../../../src/components/hr-recruiter/Interviews';
import { ProposeTimeDialog } from '../../../src/components/hr-recruiter/InterviewRequests';
import './withAppFeedback';

/** The Interview Management page (with the waiting interview times on top) and HR's "Propose a time" form. */
(window as any).mountInterviews = () => createRoot(document.getElementById('root')!).render(<div className="p-3"><Interviews ctx={{} as never} go={(...a: unknown[]) => { (window as any).__went = a; }} onChanged={() => { (window as any).__changed = ((window as any).__changed ?? 0) + 1; }} /></div>);
(window as any).mountPropose = () => createRoot(document.getElementById('root')!).render(<ProposeTimeDialog applicationId="app-9" onClose={() => { (window as any).__closed = true; }} onDone={() => { (window as any).__done = true; }} />);
