import React from 'react';
import { createRoot } from 'react-dom/client';
import { EmployeeRequestForm } from '../../../src/components/employees/EmployeeRequestForm';
import { requestEmployeeFromCandidate } from '../../../src/components/employees/candidatePrefill';
import './withAppFeedback';

/** HR's Employee Requests form, plus the call a candidate's screen makes ("Add as team member"). */
(window as any).mountRequest = () => createRoot(document.getElementById('root')!).render(<div className="p-3"><EmployeeRequestForm /></div>);
(window as any).requestFromCandidate = (id: string) => requestEmployeeFromCandidate(id);
