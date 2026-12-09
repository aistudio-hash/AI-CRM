import React from 'react';
import { createRoot } from 'react-dom/client';
import { ChangePlacementDialog } from '../../../src/components/common/ChangePlacementDialog';
import './withAppFeedback';

const teams = [
  { id: 'b0000000-0000-4000-8000-000000000001', name: 'Sales', division: 'SALES', departmentId: 'c0000000-0000-4000-8000-000000000001', createdAt: '2026-01-01' },
  { id: 'b0000000-0000-4000-8000-000000000002', name: 'Support', division: 'SUPPORT', departmentId: 'c0000000-0000-4000-8000-000000000001', createdAt: '2026-01-01' }
] as any;
const people: Record<string, any> = {
  lead: { id: 'a0000000-0000-4000-8000-000000000001', fullName: 'Lena Lead', role: 'TEAM_HEAD', teamId: 'b0000000-0000-4000-8000-000000000001', team: teams[0], department: { id: 'c0000000-0000-4000-8000-000000000001', name: 'Alpha', slug: 'alpha' }, departmentId: 'c0000000-0000-4000-8000-000000000001', managerId: null, salesSubRole: null, status: 'ACTIVE' },
  // a Meta Verifier: a Team Member of the Support team with the flag
  verifier: { id: 'a0000000-0000-4000-8000-000000000005', fullName: 'Janvi Verifier', role: 'TEAM_MEMBER', isMetaVerifier: true, isTechnicalConsultant: false, teamId: 'b0000000-0000-4000-8000-000000000002', team: teams[1], department: { id: 'c0000000-0000-4000-8000-000000000001', name: 'Alpha', slug: 'alpha' }, departmentId: 'c0000000-0000-4000-8000-000000000001', managerId: 'a0000000-0000-4000-8000-000000000003', salesSubRole: null, status: 'ACTIVE' },
  member: { id: 'a0000000-0000-4000-8000-000000000004', fullName: 'Mona Member', role: 'TEAM_MEMBER', teamId: 'b0000000-0000-4000-8000-000000000001', team: teams[0], department: { id: 'c0000000-0000-4000-8000-000000000001', name: 'Alpha', slug: 'alpha' }, departmentId: 'c0000000-0000-4000-8000-000000000001', managerId: 'a0000000-0000-4000-8000-000000000001', salesSubRole: null, status: 'ACTIVE' }
};
(window as any).mount = (who: string) => createRoot(document.getElementById('root')!).render(
  <ChangePlacementDialog member={people[who]} teams={teams} departmentId="c0000000-0000-4000-8000-000000000001" onClose={() => { (window as any).__closed = true; }} onChanged={() => { (window as any).__changed = true; }} />
);
