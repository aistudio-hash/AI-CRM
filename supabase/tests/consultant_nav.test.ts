/**
 * The Technical Consultant / Meta Verifier menu and the HR Recruiter's phone tabs (project 4,
 * docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the owner). The consultant keeps exactly the old pages
 * (the verifier without Add-ons and Follow-ups); the Recruiter keeps the desktop menu and gets five phone tabs.
 */
import { consultantMenu } from '../../src/components/support/consultant/consultantNav.js';
import { RECRUITER_PHONE_TABS } from '../../src/components/hr-recruiter/recruiterNav.js';
import { allPages, validateMenu, workspaceOfPage } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
for (const verifier of [false, true]) {
  const name = verifier ? 'Meta Verifier' : 'Technical Consultant';
  const m = consultantMenu({ verifier, newCount: 2, onboardingCount: 3, addonsCount: 1, followUpsCount: 4 });
  validateMenu(m);
  const old = ['customers', ...(verifier ? [] : ['addons', 'followups']), 'onboarding', 'client-documents', 'client-calendar', 'work-reports', 'raise-issue', 'chat', 'notifications'];
  check(same(allPages(m), old), `${name}: exactly the old menu's pages`, allPages(m));
  const labels = m.mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
  check(JSON.stringify(labels) === JSON.stringify(['Customers', 'Documents', 'Reports', 'Chat', 'Me']), `${name}: phone tabs Customers, Documents, Reports, Chat, Me`, labels);
  const cust = workspaceOfPage(m, 'onboarding')!;
  check(cust.id === 'customers' && cust.tabs.find(t => t.page === 'onboarding')?.label === (verifier ? 'Verification' : 'Onboarding') && cust.badge === (verifier ? 5 : 10),
    `${name}: Customers holds ${verifier ? 'Verification' : 'Onboarding, Add-ons and Follow-ups'}, with the counts`, cust);
  check(workspaceOfPage(m, 'client-calendar')?.id === 'client-portal', `${name}: Documents and Calendar under Client portal`);
}
check(JSON.stringify(RECRUITER_PHONE_TABS.map(t => t.label)) === JSON.stringify(['Home', 'Calls', 'Candidates', 'Interviews', 'Reports'])
  && JSON.stringify(RECRUITER_PHONE_TABS.map(t => t.id)) === JSON.stringify(['dashboard', 'calls', 'applications', 'interviews', 'reports']), 'HR Recruiter: phone tabs Home, Calls, Candidates, Interviews, Reports');
console.log(`=== ${passed} CONSULTANT AND RECRUITER MENU CHECKS PASSED ===`);
