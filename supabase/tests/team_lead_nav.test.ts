/**
 * The Sales Team Lead's menu (src/components/team-lead/teamLeadNav.ts; design Appendix A, pull request 1.3): five phone tabs, every page
 * of the old Sales Team Lead menu still reachable, Crocodial only when there is something to show, and no lead assignment (Team Leads do
 * not assign leads).
 */
import { salesTeamLeadMenu } from '../../src/components/team-lead/teamLeadNav.js';
import { resolvePage, validateMenu } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const variants = [{ crocodialSelf: false, crocodialTeam: false }, { crocodialSelf: true, crocodialTeam: false }, { crocodialSelf: false, crocodialTeam: true }, { crocodialSelf: true, crocodialTeam: true }];
for (const v of variants) validateMenu(salesTeamLeadMenu(v));
check(true, 'every variant passes the model\'s checks');
const labels = (v: typeof variants[0]) => salesTeamLeadMenu(v).mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
check(JSON.stringify(labels(variants[3])) === JSON.stringify(['Home', 'Leads', 'Crocodial', 'Team', 'Tasks']), 'phone tabs: Home, Leads, Crocodial, Team, Tasks', labels(variants[3]));
check(JSON.stringify(labels(variants[0])) === JSON.stringify(['Home', 'Leads', 'Visits', 'Team', 'Tasks']), 'without Crocodial: Field visits instead', labels(variants[0]));
const OLD = ['overview', 'my-leads', 'my-potential', 'my-onboarding', 'my-part-payments', 'customers', 'assigned-tasks', 'performance', 'field-visits', 'team-members', 'chat',
  'raise-issue', 'work-reports', 'notifications', 'my-income', 'incentive-setup', 'telecaller-performance', 'quotations', 'demo-performance'];
const lost = OLD.filter(id => id !== 'overview' && resolvePage(salesTeamLeadMenu(variants[0]), id, 'overview') === 'overview');
check(lost.length === 0, 'every page of the old Sales Team Lead menu is still reachable', lost);
const ws = (v: typeof variants[0]) => salesTeamLeadMenu(v).groups.flatMap(g => g.workspaces);
check(!ws(variants[0]).some(w => w.id === 'crocodial'), 'no Crocodial when there is nothing to show');
check(JSON.stringify(ws(variants[3]).find(w => w.id === 'crocodial')?.tabs.map(t => t.page)) === JSON.stringify(['crocodial-me', 'crocodial-leads', 'crocodial']), 'connected and leading connected people: My calls, My leads, Team activity');
check(!ws(variants[3]).some(w => w.id === 'lead-assignment'), 'no lead assignment: Team Leads do not assign leads');
check(ws(variants[0]).find(w => w.id === 'team')?.tabs.some(t => t.page === 'team-members'), 'Team holds Members and access (with the hand-overs held by Sales Executives)');
check(ws(variants[0]).find(w => w.id === 'team')?.tabs.some(t => t.page === 'sales-performance'), 'and the Sales performance of the team');
console.log(`=== ${passed} SALES TEAM LEAD MENU CHECKS PASSED ===`);
