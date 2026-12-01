import React from 'react';
import { createRoot } from 'react-dom/client';
import { TeamMembers } from '../../../src/components/hr/internships/TeamMembers';
import { InternManagement } from '../../../src/components/hr/internships/InternManagement';
import './withAppFeedback';

// HR > Team Members and HR > Internship Reviews (Interns) for an intern manager (migration 20270324000100)
const w = window as any;
w.mountTeam = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><TeamMembers /></div>);
w.mountInterns = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><InternManagement /></div>);
