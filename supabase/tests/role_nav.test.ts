/**
 * The shared role-menu model (src/components/layout/roleNav.ts) and the workspace catalogue (src/components/layout/workspaces.ts):
 * addresses of workspaces and their tabs, old addresses resolving through aliases, the desktop menu and the global-search entries made from
 * one menu definition, and the catalogue's segments never reusing an old meaning.
 */
import { allPages, mobileTabItems, pageFromPath, pageOfNav, pathOfPage, resolvePage, searchTabEntries, searchEntries, toShellGroups, validateMenu, workspaceOfPage, type RoleMenu } from '../../src/components/layout/roleNav.js';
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

type P = 'home' | 'leads' | 'potential' | 'demos-a' | 'demos-b' | 'chat';
const menu: RoleMenu<P> = {
  groups: [
    { workspaces: [{ id: 'home', tabs: [{ page: 'home', label: 'Home', segment: '' }] }] },
    { label: 'Selling', workspaces: [
      { id: 'pipeline', tabs: [{ page: 'leads', label: 'Leads', segment: '' }, { page: 'potential', label: 'Potential customers', segment: 'potential-customers' }] },
      { id: 'demos', tabs: [{ page: 'demos-a', label: 'To schedule', segment: '' }, { page: 'demos-b', label: 'Scheduled', segment: 'scheduled' }] }
    ] },
    { label: 'Help', workspaces: [{ id: 'chat', tabs: [{ page: 'chat', label: 'Chat', segment: '' }] }] }
  ],
  mobileTabs: [{ workspace: 'home' }, { workspace: 'pipeline', label: 'Leads' }, { workspace: 'demos' }, { workspace: 'chat' }, { workspace: 'home', label: 'Again' }],
  aliases: { 'old-potential': 'potential', 'demo-schedule': 'demos-b', 'chat-old': 'chat' }
};

// ---- addresses
check(pathOfPage(menu, 'home') === '', 'Home has no address segment');
check(pathOfPage(menu, 'leads') === 'pipeline', 'a workspace\'s first tab is addressed by the workspace alone');
check(pathOfPage(menu, 'potential') === 'pipeline/potential-customers', 'another tab is workspace/tab');
check(pathOfPage(menu, 'demos-b') === 'demos/scheduled', 'and in the other workspace too');
check(pageFromPath(menu, ['pipeline', 'potential-customers'], 'home') === 'potential', 'two segments name the tab');
check(pageFromPath(menu, ['pipeline'], 'home') === 'leads', 'one segment names the workspace\'s first tab');
check(pageFromPath(menu, ['old-potential'], 'home') === 'potential', 'an old single segment resolves through the aliases');
check(pageFromPath(menu, ['demo-schedule'], 'home') === 'demos-b', 'an old address of a page that became a tab lands on that tab');
check(pageFromPath(menu, ['nothing-here'], 'home') === 'home', 'an unknown address opens Home');
check(pageFromPath(menu, [], 'home') === 'home', 'no segment is Home');
check(pageFromPath(menu, ['pipeline', 'nope'], 'home') === 'leads', 'a known workspace with an unknown tab opens its first tab');
check(workspaceOfPage(menu, 'demos-b')?.id === 'demos', 'the workspace of a page');
check(resolvePage(menu, 'potential', 'home') === 'potential' && resolvePage(menu, 'demo-schedule', 'home') === 'demos-b', 'an id resolves to itself or through its alias');
const noDemos: RoleMenu<P> = { ...menu, groups: menu.groups.map(g => ({ ...g, workspaces: g.workspaces.filter(w => w.id !== 'demos') })),
  mobileTabs: [{ workspace: 'home' }, { workspace: 'pipeline' }, { workspace: 'chat' }, { workspace: 'home' }, { workspace: 'chat' }] };
check(resolvePage(noDemos, 'demo-schedule', 'home') === 'home' && pageFromPath(noDemos, ['demo-schedule'], 'home') === 'home', 'an alias never opens a page the role does not have');
check(workspaceOfPage(menu, 'potential')?.id === 'pipeline', 'the workspace of another page');

// ---- one definition feeds the desktop menu and the search
const icons = Object.fromEntries(Object.entries(WORKSPACES).map(([k, v]) => [k, v.icon])) as never;
const groups = toShellGroups(menu, icons);
check(groups.length === 3 && groups[1].label === 'Selling', 'the desktop menu keeps the groups in order');
check(JSON.stringify(groups.flatMap(g => g.items.map(i => i.id))) === JSON.stringify(['home', 'pipeline', 'demos', 'chat']), 'one desktop entry per workspace, in order', groups);
check(groups[1].items[0].label === 'Sales pipeline' && groups[1].items[0].icon === WORKSPACES.pipeline.icon, 'entries take the catalogue\'s label and icon');
const search = searchEntries(menu);
check(search.some(e => e.navId === 'demos-b' && e.label === 'Scheduled' && e.parent === 'Appointo'), 'search finds a workspace tab under its workspace', search);
check(search.some(e => e.navId === 'leads' && e.label === 'Sales pipeline' && !e.parent), 'a workspace is found by its own name', search);
check(allPages(menu).length === 6, 'all pages are listed once');

// ---- what a menu choice opens
check(pageOfNav(menu, 'demos', 'home') === 'demos-a', 'a workspace from the menu opens its first tab');
check(pageOfNav(menu, 'page:demos-b', 'home') === 'demos-b', 'a search entry for a tab opens that tab');
check(pageOfNav(menu, 'demo-schedule', 'home') === 'demos-b', 'an old id still resolves');
const items = mobileTabItems(menu, 'demos-b', { chat: 3 });
check(items.length === 5 && items[2].active && !items[0].active && items[3].badge === 3 && items[1].label === 'Leads', 'phone tab items: labels, the open one marked, badges', items);
check(searchTabEntries(menu).every(e => e.navId.startsWith('page:')) && searchTabEntries(menu).some(e => e.navId === 'page:demos-b'), 'search tab entries are marked as pages');

// ---- the menu is checked
let threw = false;
try { validateMenu({ ...menu, groups: [...menu.groups, { workspaces: [{ id: 'chat', tabs: [{ page: 'chat', label: 'Chat', segment: '' }] }] }] }); } catch { threw = true; }
check(threw, 'a workspace that appears twice is refused');
threw = false;
try { validateMenu({ ...menu, mobileTabs: menu.mobileTabs.slice(0, 4) as never }); } catch { threw = true; }
check(threw, 'a phone bar without exactly five tabs is refused');
threw = false;
try { validateMenu({ ...menu, mobileTabs: [{ workspace: 'quotations' }, ...menu.mobileTabs.slice(1)] as never }); } catch { threw = true; }
check(threw, 'a phone tab must open a workspace of the menu');
check((() => { validateMenu(menu); return true; })(), 'a correct menu passes');

// ---- the catalogue
const segs = Object.values(WORKSPACES).map(w => w.segment).filter(Boolean);
check(new Set(segs).size === segs.length, 'every workspace segment is unique', segs);
check(segs.every(s => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)), 'segments are lower-case words joined by dashes', segs);
check(!segs.includes('tasks'), '"tasks" is never reused (it meant Lead Pipeline and calling sheets before)');
check(WORKSPACES['service-delivery'].label === 'Service delivery' && WORKSPACES['follow-ups'].label === 'Customer follow-ups' && WORKSPACES['notifications'].label === 'Notifications'
  && WORKSPACES['project-scope'].label === 'Project scope' && WORKSPACES['demo-languages'].label === 'Demo languages', 'the new names (spec §5.6)');

console.log(`=== ${passed} ROLE NAV CHECKS PASSED ===`);
