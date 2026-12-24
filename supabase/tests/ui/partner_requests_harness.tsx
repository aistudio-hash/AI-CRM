import React from 'react';
import { createRoot } from 'react-dom/client';
import { PartnerRequests } from '../../../src/components/hr-recruiter/PartnerRequests';
import './withAppFeedback';

/** HR's Partner Requests page in the Recruiter portal. */
(window as any).mountPartners = () => createRoot(document.getElementById('root')!).render(<div className="p-3"><PartnerRequests /></div>);
