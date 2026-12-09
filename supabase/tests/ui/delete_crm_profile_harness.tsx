import React from 'react';
import { createRoot } from 'react-dom/client';
import { TeamMembers } from '../../../src/components/hr/internships/TeamMembers';
import './withAppFeedback';

// HR > Team Members with the Delete CRM trigger and the Deleted CRM Profiles tab (migration 20270418000100)
const w = window as any;
w.mountTeam = (uid: string) => { w.__uid = uid; createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><TeamMembers /></div>); };
