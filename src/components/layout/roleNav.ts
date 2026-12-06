import type React from 'react';
import type { ShellNavGroup } from './shell';
import { WORKSPACES, type WorkspaceId } from './workspaces';

/**
 * The shape of a role's menu (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.1). One definition gives the
 * desktop menu (one entry per workspace), the tabs inside each workspace, the five phone tabs, the address of every page and the global
 * search entries, and maps old addresses and old page ids to the new places. Pure: no React rendering here. Navigation only: the database
 * decides what anyone may see or do.
 *
 * A page belongs to exactly one workspace tab. A workspace's first tab has the workspace's own address (`demos`); other tabs add a second
 * segment (`demos/scheduled`). Home has no segment.
 */
/** `badge`: a count on the tab itself (the workspace's own badge is usually their sum). */
export interface NavTab<P extends string> { page: P; label: string; segment: string; badge?: number }
export interface NavWorkspace<P extends string> { id: WorkspaceId; label?: string; tabs: NavTab<P>[]; badge?: number }
export interface NavGroup<P extends string> { label?: string; workspaces: NavWorkspace<P>[] }
/** A phone tab: the workspace it opens, an optional shorter label, and optionally the page to open (default: the workspace's first tab). */
export interface MobileTab { workspace: WorkspaceId; label?: string; page?: string }
export interface RoleMenu<P extends string> {
  groups: NavGroup<P>[];
  mobileTabs: readonly [MobileTab, MobileTab, MobileTab, MobileTab, MobileTab];
  /** Old page ids and old single address segments -> the page that now does that job. */
  aliases: Record<string, P>;
  /** Pages reachable by link or by another page's button but not listed in the menu (each still needs an address). */
  extraPages?: { page: P; segment: string }[];
}

const workspaces = <P extends string>(menu: RoleMenu<P>) => menu.groups.flatMap(g => g.workspaces);
export const workspaceLabel = (w: { id: WorkspaceId; label?: string }) => w.label ?? WORKSPACES[w.id].label;

/** Throws when the menu breaks the model's rules: a workspace or a page twice, no tabs, a phone bar that is not five workspaces of the menu. */
export function validateMenu<P extends string>(menu: RoleMenu<P>): void {
  const ws = workspaces(menu);
  const ids = ws.map(w => w.id);
  const dupWs = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dupWs) throw new Error(`workspace ${dupWs} appears twice`);
  const pages = [...ws.flatMap(w => w.tabs.map(t => t.page)), ...(menu.extraPages ?? []).map(e => e.page)];
  const dupPage = pages.find((p, i) => pages.indexOf(p) !== i);
  if (dupPage) throw new Error(`page ${dupPage} appears twice`);
  const empty = ws.find(w => !w.tabs.length);
  if (empty) throw new Error(`workspace ${empty.id} has no tab`);
  if (menu.mobileTabs.length !== 5) throw new Error(`the phone bar has ${menu.mobileTabs.length} tabs, not 5`);
  for (const t of menu.mobileTabs) {
    if (!ids.includes(t.workspace) && !(t.page && pages.includes(t.page as P))) throw new Error(`phone tab ${t.workspace} opens nothing in this menu`);
  }
}

export function workspaceOfPage<P extends string>(menu: RoleMenu<P>, page: P): NavWorkspace<P> | undefined {
  return workspaces(menu).find(w => w.tabs.some(t => t.page === page));
}

/** The address of a page below the dashboard's base: '' for Home, 'demos' for a first tab, 'demos/scheduled' for another. */
export function pathOfPage<P extends string>(menu: RoleMenu<P>, page: P): string {
  const w = workspaceOfPage(menu, page);
  if (w) {
    const seg = WORKSPACES[w.id].segment;
    const tab = w.tabs.find(t => t.page === page)!;
    return [seg, tab.segment].filter(Boolean).join('/');
  }
  return menu.extraPages?.find(e => e.page === page)?.segment ?? '';
}

/** The page an address names: workspace + tab, workspace alone (its first tab), an extra page, an alias; anything else is Home. */
export function pageFromPath<P extends string>(menu: RoleMenu<P>, segments: string[], home: P): P {
  const [first, second] = segments.filter(Boolean);
  if (!first) return home;
  const w = workspaces(menu).find(x => WORKSPACES[x.id].segment === first);
  if (w) return (second && w.tabs.find(t => t.segment === second)?.page) || w.tabs[0].page;
  const extra = menu.extraPages?.find(e => e.segment === first);
  if (extra) return extra.page;
  return resolvePage(menu, first, home);
}

/**
 * The page an id names, for links, notifications and other pages' buttons that still use old ids: the page itself if this role has it, else
 * the alias's page if this role has that, else Home. An alias never opens a page the role's menu does not have.
 */
export function resolvePage<P extends string>(menu: RoleMenu<P>, id: string, home: P): P {
  const pages = allPages(menu);
  if (pages.includes(id as P)) return id as P;
  const target = menu.aliases[id];
  return target && pages.includes(target) ? target : home;
}

export function allPages<P extends string>(menu: RoleMenu<P>): P[] {
  return [...workspaces(menu).flatMap(w => w.tabs.map(t => t.page)), ...(menu.extraPages ?? []).map(e => e.page)];
}

/** The desktop menu: one entry per workspace (its id is the workspace id), in the groups' order, with the catalogue's label and icon. */
export function toShellGroups<P extends string>(menu: RoleMenu<P>, icons: Partial<Record<WorkspaceId, React.ElementType>> = {}): ShellNavGroup[] {
  return menu.groups.map(g => ({
    label: g.label,
    items: g.workspaces.map(w => ({ id: w.id, label: workspaceLabel(w), icon: icons[w.id] ?? WORKSPACES[w.id].icon, badge: w.badge }))
  }));
}

/** What global search offers: each workspace by its name (opening its first tab) and each other tab as "Workspace › Tab". */
export function searchEntries<P extends string>(menu: RoleMenu<P>): { navId: P; label: string; parent?: string }[] {
  return workspaces(menu).flatMap(w => w.tabs.map((t, i) =>
    i === 0 ? { navId: t.page, label: workspaceLabel(w) } : { navId: t.page, label: t.label, parent: workspaceLabel(w) }));
}

/**
 * The page a menu choice opens. The desktop menu and the phone tabs give workspace ids (a workspace opens its first tab; a phone tab may
 * name its page); search's tab entries are marked "page:<id>". A workspace and a page can share a name (the Demos workspace and its
 * Scheduled page are both "demos"), which is why a menu choice and a page id are told apart.
 */
export function pageOfNav<P extends string>(menu: RoleMenu<P>, id: string, home: P): P {
  if (id.startsWith('page:')) return resolvePage(menu, id.slice(5), home);
  const ws = workspaces(menu).find(w => w.id === id);
  if (ws) return ws.tabs[0].page;
  const tab = menu.mobileTabs.find(m => m.workspace === id && m.page);
  return resolvePage(menu, tab ? (tab.page as string) : id, home);
}

/** The phone tabs as DashboardShell draws them: catalogue icon, short label, the open one marked. */
export function mobileTabItems<P extends string>(menu: RoleMenu<P>, page: P, badges: Partial<Record<WorkspaceId, number>> = {}) {
  const current = workspaceOfPage(menu, page);
  return menu.mobileTabs.map(t => ({
    id: t.workspace, label: t.label ?? WORKSPACES[t.workspace].label, icon: WORKSPACES[t.workspace].icon, badge: badges[t.workspace],
    active: t.page ? page === t.page : current?.id === t.workspace
  }));
}

/** Global search entries for the tabs inside workspaces (the workspaces themselves come from the desktop menu). */
export function searchTabEntries<P extends string>(menu: RoleMenu<P>): { navId: string; label: string; parent?: string }[] {
  return searchEntries(menu).filter(e => e.parent).map(e => ({ navId: `page:${e.navId}`, label: e.label, parent: e.parent }));
}
