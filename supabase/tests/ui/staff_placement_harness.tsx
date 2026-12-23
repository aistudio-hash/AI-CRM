import React from 'react';
import { createRoot } from 'react-dom/client';
import { ChangePlacementDialog } from '../../../src/components/common/ChangePlacementDialog';
import { StaffManagementPanel } from '../../../src/components/common/StaffManagementPanel';
import './withAppFeedback';

const DEPARTMENT = 'c0000000-0000-4000-8000-000000000001';
const department = { id: DEPARTMENT, name: 'Alpha', slug: 'alpha' };
const teams = [
  { id: 'b0000000-0000-4000-8000-000000000001', name: 'Sales', division: 'SALES', departmentId: DEPARTMENT, createdAt: '2026-01-01' },
  { id: 'b0000000-0000-4000-8000-000000000002', name: 'Support', division: 'SUPPORT', departmentId: DEPARTMENT, createdAt: '2026-01-01' },
  { id: 'b0000000-0000-4000-8000-000000000003', name: 'General', division: 'GENERAL', departmentId: DEPARTMENT, createdAt: '2026-01-01' }
] as any;
const [sales, support] = teams;
const teamsIn = (divisions: string[]) => teams.filter((t: any) => divisions.includes(t.division));
const person = (n: string, fullName: string, role: string, team: any, more: Record<string, unknown> = {}) => ({
  id: `a0000000-0000-4000-8000-00000000000${n}`, fullName, email: `${fullName.toLowerCase().replace(' ', '.')}@example.com`, role, teamId: team?.id ?? null, team: team ?? null,
  department, departmentId: DEPARTMENT, managerId: null, salesSubRole: null, headDivision: null, jobRole: null, status: 'ACTIVE', createdAt: '2026-01-01T00:00:00Z', ...more
});
const placedIn = (n: string, name: string, slug: string) => ({ departmentId: `c0000000-0000-4000-8000-00000000000${n}`, department: { id: `c0000000-0000-4000-8000-00000000000${n}`, name, slug } });
// a database that does not have job roles yet gives people without one
const older = ({ jobRole: _, ...rest }: Record<string, any>) => rest;
const people: Record<string, any> = {
  lead: person('1', 'Lena Lead', 'TEAM_HEAD', sales),
  supportLead: person('3', 'Sam Support', 'TEAM_HEAD', support),
  member: person('4', 'Mona Member', 'TEAM_MEMBER', sales, { managerId: 'a0000000-0000-4000-8000-000000000001' }),
  // a Meta Verifier: a Team Member of the Support team with the flag
  verifier: person('5', 'Vera Verifier', 'TEAM_MEMBER', support, { isMetaVerifier: true, isTechnicalConsultant: false, managerId: 'a0000000-0000-4000-8000-000000000003' }),
  associate: person('6', 'Bela Associate', 'TEAM_MEMBER', sales, { salesSubRole: 'BUSINESS_ASSOCIATE', managerId: 'a0000000-0000-4000-8000-000000000001' }),
  influencer: person('7', 'Ina Influencer', 'TEAM_MEMBER', sales, { salesSubRole: 'INFLUENCER', managerId: 'a0000000-0000-4000-8000-000000000001' }),
  salesHead: person('8', 'Hana Head', 'DEPARTMENT_HEAD', null, { headDivision: 'SALES' }),
  openHead: person('9', 'Omar Open', 'DEPARTMENT_HEAD', null, { jobRole: 'TELECALLER' }),
  supportHead: person('a', 'Uma Head', 'DEPARTMENT_HEAD', null, { headDivision: 'SUPPORT' }),
  // works in Alpha without being placed there
  sharedHead: person('b', 'Shan Shared', 'DEPARTMENT_HEAD', null, { headDivision: 'SALES', ...placedIn('2', 'Beta', 'beta') }),
  // departments that differ: an office without Sales; International, where one team does Sales and Support; Amuwa Design Studio, with an old Sales team nobody uses
  officeHead: person('c', 'Olga Office', 'DEPARTMENT_HEAD', null, placedIn('3', 'Office', 'office')),
  abroadHead: person('d', 'Ira Abroad', 'DEPARTMENT_HEAD', null, placedIn('4', 'International', 'international')),
  studioHead: person('e', 'Stu Studio', 'DEPARTMENT_HEAD', null, placedIn('5', 'Amuwa Design Studio', 'designstudio'))
};
people.olderLead = older(people.lead);
people.olderAssociate = older(people.associate);
// the stand-in API answers with these and changes them, so what the list loads after a change is what was saved
(window as any).__people = people;

const root = () => createRoot(document.getElementById('root')!);
const w = window as any;
/** The dialog on its own, over a department with the given teams. */
w.mount = (who: string, divisions = ['SALES', 'SUPPORT'], slug = 'alpha') => root().render(
  <ChangePlacementDialog member={people[who]} teams={teamsIn(divisions)} departmentSlug={slug} departmentId={DEPARTMENT} onClose={() => { w.__closed = true; }} onChanged={() => { w.__changed = true; }} />
);
/** The real staff list (Team Member Management > Team Members) of a department, where the dialog is opened. */
w.mountList = (slug = 'alpha', divisions = ['SALES', 'SUPPORT']) => {
  const shown = slug === 'alpha' ? department : Object.values(people).find(p => p.department.slug === slug)!.department;
  w.__shown = shown.id;
  w.__departments = [{ id: slug, slug, dbId: shown.id, name: shown.name, facetOf: null, facetDivision: null }];
  w.__teams = teamsIn(divisions);
  root().render(<div className="p-3"><StaffManagementPanel departmentSlug={slug} view="directory" /></div>);
};
