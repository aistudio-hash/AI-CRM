/**
 * The Telecaller menu (src/components/telecaller/tcNav.ts; design docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md
 * Appendix A): the five phone tabs, every page of the old menu still reachable, old addresses landing on the new places, Crocodial and
 * Field visits as workspaces, and the new names.
 */
import { tcMenu } from '../../src/components/telecaller/tcNav.js';
import { pageFromPath, pathOfPage, resolvePage, validateMenu, workspaceOfPage } from '../../src/components/layout/roleNav.js';
import { WORKSPACES } from '../../src/components/layout/workspaces.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const m = tcMenu();
validateMenu(m);
check(true, 'the menu passes the model\'s checks');
const labels = m.mobileTabs.map(t => t.label ?? WORKSPACES[t.workspace].label);
check(JSON.stringify(labels) === JSON.stringify(['Home', 'Calling', 'Leads', 'Appointo', 'Crocodial']), 'phone tabs: Home, Calling, Leads, Appointo, Crocodial', labels);

const OLD_IDS = ['home', 'tasks', 'leads', 'demos', 'call-performance', 'work-reports', 'raise-issue', 'notifications', 'income',
  'fv-overview', 'fv-assigned', 'fv-add', 'fv-all', 'fv-mine', 'fv-department', 'fv-accounts', 'fv-returned', 'fv-my-visits', 'fv-history'];
const lost = OLD_IDS.filter(id => id !== 'home' && resolvePage(m, id, 'home') === 'home');
check(lost.length === 0, 'every page of the old menu is still reachable', lost);

const ws = (id: string) => m.groups.flatMap(g => g.workspaces).find(w => w.id === id);
check(ws('calling-lists')?.tabs[0].page === 'tasks' && WORKSPACES['calling-lists'].label === 'Calling lists', 'the calling sheets are "Calling lists"');
check(ws('my-leads')?.tabs[0].page === 'leads', 'My leads is the Telecaller\'s leads page');
check(JSON.stringify(ws('demos')?.tabs.map(t => t.label)) === JSON.stringify(['My appointments']), 'Appointo: My appointments (Appointo V1; was My bookings)');
check(JSON.stringify(ws('crocodial')?.tabs.map(t => t.label)) === JSON.stringify(['My calls', 'Crocodial leads']), 'Crocodial: My calls, Crocodial leads');
check(JSON.stringify(ws('field-visits')?.tabs.map(t => t.label)) === JSON.stringify(['Overview', 'Assigned', 'My visits', 'History']), 'Field visits: the four tabs');
check(JSON.stringify(ws('my-performance')?.tabs.map(t => [t.page, t.label])) === JSON.stringify([['my-performance', 'My score'], ['call-performance', 'My calls']]) && WORKSPACES['my-performance'].label === 'My performance',
  'My performance: the score first, My Call Performance is its second tab');
check(pageFromPath(m, ['my-performance'], 'home') === 'my-performance' && pathOfPage(m, 'call-performance') === 'my-performance/calls', 'and both have an address');
check(!!ws('notifications') && !!ws('raise-issue') && !ws('chat') && !ws('settings'), 'Help: Notifications and Raise an issue (no Chat or Settings added)');

// old addresses
check(pageFromPath(m, ['tasks'], 'home') === 'tasks' && pathOfPage(m, 'tasks') === 'calling-lists', 'the old Tasks address opens Calling lists');
check(pageFromPath(m, ['leads'], 'home') === 'leads' && pathOfPage(m, 'leads') === 'my-leads', 'the old Leads address opens My leads');
check(pageFromPath(m, ['call-performance'], 'home') === 'call-performance', 'the old call-performance address opens the calls');
check(pageFromPath(m, ['field-visit-my-visits'], 'home') === 'fv-my-visits' && pageFromPath(m, ['field-visit-all-leads'], 'home') === 'fv-overview', 'old field-visit addresses open the new tabs');
check(pageFromPath(m, ['demos'], 'home') === 'demos' && workspaceOfPage(m, 'demos')?.id === 'demos', 'Appointo keeps the Demos address');
check(pathOfPage(m, 'fv-add') === 'add-lead', 'Add lead keeps an address');

console.log(`=== ${passed} TELECALLER MENU CHECKS PASSED ===`);
