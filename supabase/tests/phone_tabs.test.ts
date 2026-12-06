/**
 * Phone tabs for the dashboards whose desktop menu stays as it is (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md,
 * approved by the owner): International / Reseller (unified), the General team member and the General Team Lead.
 */
import { generalLeadPhoneTabs, generalMemberPhoneTabs, unifiedPhoneTabs } from '../../src/components/layout/phoneTabs.js';
import { canOpen } from '../../src/components/unified/unifiedNav.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const labels = (t: { label: string }[]) => t.map(x => x.label);
const activeOf = (t: { label: string; active: boolean }[]) => t.filter(x => x.active).map(x => x.label);

for (const who of ['HEAD', 'LEAD', 'MEMBER'] as const) {
  const t = unifiedPhoneTabs(who, 'overview');
  const want = ['Home', 'Leads', 'Customers', 'Tasks', who === 'MEMBER' ? 'Me' : 'Team'];
  check(JSON.stringify(labels(t)) === JSON.stringify(want), `unified ${who}: phone tabs ${want.join(', ')}`, labels(t));
  check(t.every(x => canOpen(who, x.id as any)), `unified ${who}: every tab opens a page this person may open`, t.map(x => x.id));
  check(JSON.stringify(activeOf(unifiedPhoneTabs(who, 'sales-onboarding'))) === '["Leads"]' && JSON.stringify(activeOf(unifiedPhoneTabs(who, 'support-tickets'))) === '["Customers"]',
    `unified ${who}: a sales step marks Leads, a support page marks Customers`);
}
check(JSON.stringify(activeOf(unifiedPhoneTabs('HEAD', 'task-daily'))) === '["Tasks"]', 'unified: any task page marks Tasks');

const m = generalMemberPhoneTabs('potential');
check(JSON.stringify(labels(m)) === JSON.stringify(['Home', 'Leads', 'Customers', 'Tasks', 'Me']) && JSON.stringify(m.map(x => x.id)) === JSON.stringify(['home', 'leads', 'customers', 'work-tasks', 'notifications']),
  'General team member: Home, Leads, Customers, Tasks, Me', m);
check(JSON.stringify(activeOf(m)) === '["Leads"]', 'General team member: a pipeline step marks Leads');
const l = generalLeadPhoneTabs('my-onboarding');
check(JSON.stringify(labels(l)) === JSON.stringify(['Home', 'Leads', 'Customers', 'Tasks', 'Me']) && JSON.stringify(l.map(x => x.id)) === JSON.stringify(['overview', 'my-leads', 'customers', 'assigned-tasks', 'notifications']),
  'General Team Lead: Home, Leads, Customers, Tasks, Me', l);
check(JSON.stringify(activeOf(l)) === '["Leads"]', 'General Team Lead: a pipeline step marks Leads');
console.log(`=== ${passed} PHONE TAB CHECKS PASSED ===`);
