import { ScopeBar } from '../scope/ScopeBar';
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Bug, CalendarDays, Check, ChevronDown, Clock3, Crown, LogOut, Megaphone, Menu, Moon, Palette, Sun, Wallet, X } from 'lucide-react';
import { isDarkTheme, setTheme, THEMES, toggleTheme, useTheme, type ThemeInfo } from '../../lib/theme';
import { DOCUMENTATION_ROUTE } from '../../lib/documentation';
import { closeMenu, toggleMenu, useMenu } from './menuState';
import { attendanceRequested } from '../attendance/attendanceEvents';
import { StaffReminderBanner, useStaffReminders } from '../attendance/StaffReminders';
import { meetingRequestedFromUrl, useOpenMeetingRequest } from '../meetings/meetingEvents';
import { useBugAccess } from '../bugs/bugUi';
import { useRememberedOverlay } from '../../hooks/useRememberedOverlay';
import { useOpenBugsRequest } from '../bugs/bugEvents';
import { noticeRequested, useOpenNoticeRequest } from '../notices/noticeEvents';
import { useNoticeUnread } from '../notices/useNoticeUnread';
import { useOpenWalletRequest } from '../wallet/walletEvents';
import { GlobalSearchTrigger, useSearchPages } from '../search/GlobalSearch';
import type { SearchPage } from '../../lib/search/searchEngine';

// The Attendance section (20261230000400) is part of every dashboard's side panel; loaded only when opened.
const AttendancePage = React.lazy(() => import('../attendance/AttendancePage'));
export const ATTENDANCE_NAV_ID = '__attendance';
// Meetings (20270101000500): the one calendar with Google Calendar, booking links and CEO requests, also in every dashboard's menu
const MeetingsPage = React.lazy(() => import('../meetings/MeetingsPage'));
export const MEETINGS_NAV_ID = '__meetings';
// Bugs (20270122000300): the Developers team's section, added to the menu ONLY of the developers the database names
const BugsPage = React.lazy(() => import('../bugs/BugsPage'));
export const BUGS_NAV_ID = '__bugs';
// Notice Board (20270131000200): every dashboard, everyone reads; publishers also send
const NoticeBoard = React.lazy(() => import('../notices/NoticeBoard'));
export const NOTICES_NAV_ID = '__notices';
// CEO Availability (20270201000100): the HR dashboards only, immediately below the Notice Board
const CeoAvailabilityPage = React.lazy(() => import('../meetings/CeoAvailabilityPage'));
export const CEO_AVAILABILITY_NAV_ID = '__ceo_availability';
// Wallet (20270207000100): every employee dashboard, below the Notice Board; each person sees only their own
const WalletPage = React.lazy(() => import('../wallet/WalletPage'));
export const WALLET_NAV_ID = '__wallet';
const OVERLAYS = [ATTENDANCE_NAV_ID, MEETINGS_NAV_ID, BUGS_NAV_ID, NOTICES_NAV_ID, CEO_AVAILABILITY_NAV_ID, WALLET_NAV_ID] as const;
/** Google's sign-in comes back to /?tab=meetings&google=...: open Meetings at once so the outcome is shown. */
// ?tab=meetings, or a tapped meeting push (/?open=meeting&id=...: Meetings opens on that meeting)
export const meetingsRequested = () => typeof window !== 'undefined'
  && (new URLSearchParams(window.location.search).get('tab') === 'meetings' || meetingRequestedFromUrl(window.location.search));

/**
 * The shared dashboard shell (the Department Head design handoff): a white sidebar with an Amuwa brand block,
 * grouped navigation with a tinted active item, a top bar with a menu button, search, actions and the signed-in
 * person, and a calm light page. Every dashboard builds its chrome from these pieces, so they all look alike,
 * while each keeps its own navigation items, labels and pages.
 *
 * Simple dashboards use <DashboardShell>. Dashboards with custom navigation (a pipeline sub-tree, department
 * sub-menus) use the smaller pieces: <SidebarFrame>, <SidebarBrand>, <NavButton>, <NavGroupLabel>, <TopBar>.
 */

export interface ShellNavItem {
  id: string;
  label: string;
  icon: React.ElementType;
  /** A count of things waiting (a small amber pill, hidden when 0). */
  badge?: number;
  /** A plain count that is always shown, even when 0 (neutral pill). */
  count?: number;
  /** Sub-pages: the entry opens and closes a nested list (Leads → Lead List, Lead Assign). It is not a page itself. */
  children?: { id: string; label: string; badge?: number }[];
}
export interface ShellNavGroup {
  label?: string;
  items: ShellNavItem[];
  /** The section heading opens and closes the section (open by default; it stays open while one of its pages is open). Off unless set. */
  collapsible?: boolean;
}

/**
 * Sorts a flat list of menu entries into labelled sections (the way the Department Head's menu reads: Overview on top, then
 * Work / Customers / Team ...). `spec` names each section's entries by id, in the order to show them; an entry that no
 * section names goes into the last section, so a new page is never lost.
 */
export function groupNavItems<T extends { id: string }>(items: T[], spec: { label?: string; ids: string[]; collapsible?: boolean }[]): { label?: string; items: T[]; collapsible?: boolean }[] {
  const byId = new Map(items.map(i => [i.id, i]));
  const named = new Set(spec.flatMap(s => s.ids));
  const groups = spec.map(s => ({ label: s.label, collapsible: s.collapsible, items: s.ids.map(id => byId.get(id)).filter((i): i is T => Boolean(i)) }));
  const rest = items.filter(i => !named.has(i.id));
  if (rest.length && groups.length) groups[groups.length - 1].items.push(...rest);
  return groups.filter(g => g.items.length > 0);
}

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase())
    .join('') || '?';

/**
 * The navigation panel's look (the deep navy sidebar), shared by every sidebar (this shell, the department sidebar and the
 * Team Member menu) so they all match: a tinted active row with a cyan marker on its left edge, calm inactive rows that brighten
 * on hover, small uppercase section labels and pills that read on the dark panel.
 */
export const navStyles = {
  panel: 'app-nav bg-navy-900 text-navy-100 border-r border-white/[0.06]',
  item: (active: boolean) =>
    `group w-full flex items-center gap-[11px] px-2.5 py-2.5 rounded-[9px] text-sm text-left transition-colors ${
      active ? 'bg-white/[0.09] text-white font-semibold shadow-[inset_3px_0_0_0_rgb(var(--c-nav-accent))]' : 'text-navy-100/85 font-medium hover:bg-white/[0.05] hover:text-white'
    }`,
  subItem: (active: boolean) =>
    `w-full flex items-center gap-2 px-2.5 py-2 rounded-[9px] text-[13.5px] text-left transition-colors ${
      active ? 'bg-white/[0.09] text-white font-semibold shadow-[inset_3px_0_0_0_rgb(var(--c-nav-accent))]' : 'text-navy-100/75 font-medium hover:bg-white/[0.05] hover:text-white'
    }`,
  icon: (active: boolean) => `w-[18px] h-[18px] shrink-0 transition-colors ${active ? 'text-[rgb(var(--c-nav-accent))]' : 'text-navy-300 group-hover:text-navy-100'}`,
  label: 'px-2.5 pb-1.5 text-[10.5px] font-bold uppercase tracking-[0.12em] text-navy-300',
  count: (active: boolean) => `shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 ${active ? 'bg-white/15 text-white' : 'bg-white/[0.07] text-navy-200'}`,
  badge: 'shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 bg-amber-400/[0.16] text-amber-200',
  divider: 'border-white/[0.08]',
  subTree: 'border-l border-white/10'
};

/** One navigation entry. */
export const NavButton: React.FC<{
  label: string;
  icon: React.ElementType;
  active: boolean;
  onClick: () => void;
  badge?: number;
  count?: number;
  children?: React.ReactNode;
}> = ({ label, icon: Icon, active, onClick, badge, count, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-current={active ? 'page' : undefined}
    className={navStyles.item(active)}
  >
    <Icon className={navStyles.icon(active)} strokeWidth={1.9} aria-hidden="true" />
    <span className="flex-1 min-w-0 truncate">{label}</span>
    {count !== undefined && (
      <span className={navStyles.count(active)}>{count}</span>
    )}
    {badge ? <span className={navStyles.badge}>{badge > 99 ? '99+' : badge}</span> : null}
    {children}
  </button>
);

/** A menu entry with a nested list of pages. Open while one of its pages is the active one; the button opens and closes it. */
export const NavParent: React.FC<{
  item: ShellNavItem;
  active: string;
  onSelect: (id: string) => void;
}> = ({ item, active, onSelect }) => {
  const kids = item.children ?? [];
  const hasActive = kids.some(k => k.id === active);
  const [open, setOpen] = useState(hasActive);
  useEffect(() => {
    if (hasActive) setOpen(true);
  }, [hasActive]);
  const Icon = item.icon;
  const listId = `nav-sub-${item.id}`;
  return (
    <div className="flex flex-col gap-0.5">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-controls={listId}
        className={`group w-full flex items-center gap-[11px] px-2.5 py-2.5 rounded-[9px] text-sm text-left transition-colors ${
          hasActive ? 'text-white font-semibold' : 'text-navy-100/85 font-medium hover:bg-white/[0.05] hover:text-white'
        }`}
      >
        <Icon className={navStyles.icon(hasActive)} strokeWidth={1.9} aria-hidden="true" />
        <span className="flex-1 min-w-0 truncate">{item.label}</span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-navy-300 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div id={listId} className="flex flex-col gap-0.5 ml-[19px] pl-2.5 border-l border-white/10">
          {kids.map(k => {
            const on = active === k.id;
            return (
              <button
                key={k.id}
                type="button"
                onClick={() => onSelect(k.id)}
                aria-current={on ? 'page' : undefined}
                className={navStyles.subItem(on)}
              >
                <span className="flex-1 min-w-0 leading-snug" title={k.label}>{k.label}</span>
                {k.badge ? <span className={navStyles.badge}>{k.badge > 99 ? '99+' : k.badge}</span> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const NavGroupLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className={navStyles.label}>{children}</div>
);

/** A section heading that opens and closes its section (same look as NavGroupLabel, plus a chevron). */
export const CollapsibleGroupLabel: React.FC<{ label: string; open: boolean; onToggle: () => void; controls: string }> = ({ label, open, onToggle, controls }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-expanded={open}
    aria-controls={controls}
    className="flex items-center justify-between px-2.5 pb-1.5 text-[10.5px] font-bold uppercase tracking-[0.12em] text-navy-300 hover:text-navy-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 rounded"
  >
    {label}
    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
  </button>
);

/** The hamburger that lives in the sidebar, to the right of the brand: collapses the sidebar on desktop, closes the drawer on small screens. */
export const SidebarToggle: React.FC = () => (
  <button
    type="button"
    onClick={toggleMenu}
    className="shrink-0 w-10 h-10 rounded-[9px] text-navy-200 hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors"
    aria-label="Collapse menu"
    aria-controls="app-sidebar"
  >
    <Menu className="w-5 h-5 hidden lg:block" aria-hidden="true" />
    <X className="w-[18px] h-[18px] lg:hidden" aria-hidden="true" />
  </button>
);

/** The Amuwa mark on a white tile (the full logo's wordmark is unreadable at this size). */
export const BrandMark: React.FC<{ onDark?: boolean }> = ({ onDark = false }) => (
  <span className={`shrink-0 w-10 h-10 rounded-xl bg-white flex items-center justify-center ${onDark ? 'shadow-[0_0_0_1px_rgba(255,255,255,0.12),0_6px_16px_rgba(0,0,0,0.25)]' : 'border border-slate-200 shadow-sm'}`}>
    <img src="/favicon-192.png" alt="Amuwa" className="w-7 h-7 object-contain" />
  </span>
);

export const SidebarBrand: React.FC<{ title: string; subtitle?: string; onClose?: () => void }> = ({ title, subtitle }) => (
  <div className="flex items-center gap-2.5 pl-1 pr-1 pb-4 border-b border-white/[0.08]">
    <BrandMark onDark />
    <div className="flex-1 min-w-0 leading-tight">
      <span className="block text-base font-extrabold text-white tracking-tight truncate">{title}</span>
      {subtitle && <span className="block text-xs text-navy-300 truncate">{subtitle}</span>}
    </div>
    <SidebarToggle />
  </div>
);

/** The sidebar: a drawer on small screens (opened by the hamburger), a sticky column from lg up that the hamburger can collapse. */
export const SidebarFrame: React.FC<{
  ariaLabel: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Legacy props: the open state now lives in the shared menu store. */
  open?: boolean;
  onClose?: () => void;
}> = ({ ariaLabel, children, footer }) => {
  const { open, collapsed } = useMenu();
  const ref = useRef<HTMLElement>(null);
  // an opened drawer takes keyboard focus, so Tab walks its links instead of the page behind the backdrop
  useEffect(() => {
    if (open) ref.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    <>
      {open && <div className="fixed inset-0 bg-navy-950/45 z-40 lg:hidden" onClick={closeMenu} aria-hidden="true" />}
      <aside
        ref={ref}
        id="app-sidebar"
        tabIndex={-1}
        // closed on a phone or tablet it is off screen and out of the tab order; from lg up it is a sticky column (or hidden when collapsed)
        className={`fixed lg:sticky top-0 left-0 h-screen w-[264px] max-w-[85vw] shrink-0 ${navStyles.panel} z-50 flex flex-col p-3.5 pb-5 gap-5 overflow-y-auto overscroll-contain outline-none transition-[transform,visibility] ${
          open ? 'translate-x-0 shadow-xl' : '-translate-x-full max-lg:invisible'
        } ${collapsed ? 'lg:hidden' : 'lg:translate-x-0'}`}
        aria-label={ariaLabel}
      >
        {children}
        <div className={`mt-auto pt-3 border-t ${navStyles.divider} flex flex-col gap-0.5`}>
          <DocumentationLink />
          {footer}
        </div>
      </aside>
    </>
  );
};

/** "User Documentation": opens /documentation (the help pages) in a new tab, from every dashboard. */
export const DocumentationLink: React.FC = () => (
  <a
    href={DOCUMENTATION_ROUTE}
    target="_blank"
    rel="noopener noreferrer"
    className={navStyles.item(false)}
  >
    <BookOpen className={navStyles.icon(false)} strokeWidth={1.9} aria-hidden="true" /> User Documentation
  </a>
);

/**
 * Sign out: a compact icon button that sits in the top bar, right beside the profile avatar (every dashboard uses this one component;
 * the sidebar no longer has a Sign out row). It only calls the sign-out the dashboard passes in: the logout, the cleanup and the
 * redirect are unchanged.
 */
export const SignOutButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title="Sign out"
    aria-label="Sign out"
    className="shrink-0 w-10 h-10 rounded-xl text-slate-500 hover:text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 flex items-center justify-center transition-colors"
  >
    <LogOut className="w-[18px] h-[18px]" strokeWidth={1.9} aria-hidden="true" />
  </button>
);

/**
 * Light / Dark switch (src/lib/theme.ts): a sun in a dark theme, a moon in a light theme, crossfading as it switches. It goes to the
 * person's dark theme and back to their light theme (chosen in the ThemePicker). In the top bar of every dashboard, beside Sign out;
 * on a phone the top bar has no room for it and the ThemePicker, which lists the light and the dark themes, does both jobs.
 */
export const ThemeToggle: React.FC = () => {
  const dark = isDarkTheme(useTheme());
  const label = dark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
      aria-pressed={dark}
      className="relative shrink-0 w-10 h-10 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 hidden sm:flex items-center justify-center transition-colors"
    >
      <Sun className={`absolute w-[18px] h-[18px] transition-all duration-300 ${dark ? 'opacity-100 rotate-0 scale-100' : 'opacity-0 -rotate-90 scale-50'}`} strokeWidth={1.9} aria-hidden="true" />
      <Moon className={`absolute w-[18px] h-[18px] transition-all duration-300 ${dark ? 'opacity-0 rotate-90 scale-50' : 'opacity-100 rotate-0 scale-100'}`} strokeWidth={1.9} aria-hidden="true" />
    </button>
  );
};

/** A small picture of a theme: its sidebar, page and primary colour (the theme's own colours, whatever theme is on). */
const ThemeSwatch: React.FC<{ theme: ThemeInfo }> = ({ theme }) => {
  const [page, sidebar, primary] = theme.swatch;
  return (
    <span className="shrink-0 w-10 h-7 rounded-md overflow-hidden flex border border-slate-200" style={{ background: page }} aria-hidden="true">
      <span className="w-3 h-full" style={{ background: sidebar, borderRight: '1px solid rgba(0, 0, 0, 0.08)' }} />
      <span className="flex-1 flex items-center justify-center">
        <span className="w-3.5 h-3.5 rounded-full" style={{ background: primary }} />
      </span>
    </span>
  );
};

/**
 * Theme picker (src/lib/theme.ts): a palette button beside the Light / Dark switch that lists every colour theme, light and dark, with
 * a swatch. Choosing one switches the whole CRM and is remembered for the signed-in person.
 */
export const ThemePicker: React.FC = () => {
  const current = useTheme();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const outside = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', keys);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', keys);
    };
  }, [open]);

  // up and down arrows move between the themes
  const moveFocus = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };

  const group = (scheme: 'light' | 'dark', title: string) => (
    <div role="group" aria-label={title}>
      <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-500">{title}</div>
      {THEMES.filter(t => t.scheme === scheme).map(t => (
        <button
          key={t.id}
          type="button"
          role="menuitemradio"
          aria-checked={current === t.id}
          onClick={() => {
            setTheme(t.id);
            setOpen(false);
            button.current?.focus();
          }}
          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 ${
            current === t.id ? 'bg-blue-50 text-slate-900 font-semibold' : 'text-slate-700 font-medium hover:bg-slate-100'
          }`}
        >
          <ThemeSwatch theme={t} />
          <span className="flex-1 min-w-0 truncate">{t.name}</span>
          {current === t.id && <Check className="w-4 h-4 shrink-0 text-blue-600" strokeWidth={2.4} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(o => !o)}
        title="Colour theme"
        aria-label="Colour theme"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`shrink-0 w-10 h-10 rounded-xl hover:text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 flex items-center justify-center transition-colors ${
          open ? 'bg-slate-100 text-slate-900' : 'text-slate-500'
        }`}
      >
        <Palette className="w-[18px] h-[18px]" strokeWidth={1.9} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Colour theme"
          onKeyDown={moveFocus}
          className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200 bg-white shadow-xl p-1.5 z-50"
        >
          {group('light', 'Light themes')}
          {group('dark', 'Dark themes')}
        </div>
      )}
    </div>
  );
};

/** The signed-in person: initials, name and role. */
export const UserChip: React.FC<{ name: string; role: string }> = ({ name, role }) => (
  <div className="flex items-center gap-2.5 pl-2.5 ml-1">
    <div className="w-[38px] h-[38px] rounded-full bg-navy-800 text-white font-extrabold text-[13px] flex items-center justify-center shrink-0 ring-2 ring-white shadow-[0_0_0_3px_rgb(var(--c-blue-100))]" aria-hidden="true">
      {initialsOf(name)}
    </div>
    <div className="hidden sm:block leading-tight min-w-0">
      <div className="text-sm font-bold text-slate-900 truncate max-w-[10rem]">{name}</div>
      <div className="text-xs text-slate-500 truncate max-w-[10rem]">{role}</div>
    </div>
  </div>
);

/**
 * The top-bar hamburger: it appears only while the sidebar is out of sight (a phone or tablet, or a collapsed sidebar on
 * desktop) and brings it back. While the sidebar is open, its own hamburger (next to the brand) is the one to use.
 */
export const MenuButton: React.FC = () => {
  const { open, collapsed, toggle } = useMenu();
  return (
    <button
      type="button"
      onClick={toggle}
      className={`shrink-0 w-11 h-11 rounded-xl border border-slate-200 bg-white text-slate-900 flex items-center justify-center hover:bg-slate-50 ${collapsed ? '' : 'lg:hidden'}`}
      aria-label="Toggle menu"
      aria-controls="app-sidebar"
      aria-expanded={open || !collapsed}
    >
      <Menu className="w-5 h-5" aria-hidden="true" />
    </button>
  );
};

/** The top bar: hamburger, a left slot (search or a context line), actions and the person. */
export const TopBar: React.FC<{
  /** Legacy prop: the hamburger now toggles the shared menu itself. */
  onMenu?: () => void;
  left?: React.ReactNode;
  actions?: React.ReactNode;
  user?: { name: string; role: string };
  /** Shows the Sign out button beside the avatar. */
  onSignOut?: () => void;
}> = ({ left, actions, user, onSignOut }) => (
  <header className="bg-white border-b border-slate-200 px-3 sm:px-6 lg:px-8 py-3 flex items-center gap-2 sm:gap-3 sticky top-0 z-30">
    <MenuButton />
    {left && <div className="flex-1 min-w-0 flex items-center">{left}</div>}
    <div className={`${left ? '' : 'ml-auto'} flex items-center gap-1 sm:gap-2 shrink-0`}>
      {/* global search (Ctrl / Cmd + K): the same palette from the keyboard, this field, or the phone's search icon */}
      <GlobalSearchTrigger />
      {actions}
      <ThemePicker />
      <ThemeToggle />
      {user && <UserChip name={user.name} role={user.role} />}
      {onSignOut && <SignOutButton onClick={onSignOut} />}
    </div>
  </header>
);

/** Page title block used at the top of every page: 26px title, one calm line below, actions on the right. */
export const PageTitle: React.FC<{ title: string; subtitle?: string; actions?: React.ReactNode }> = ({ title, subtitle, actions }) => (
  <div className="flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0">
      <h1 className="text-[26px] leading-tight font-extrabold tracking-[-0.02em] text-slate-900">{title}</h1>
      {subtitle && <p className="mt-1.5 text-[15px] text-slate-600 max-w-2xl">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

interface DashboardShellProps {
  /** Brand block: "Amuwa" + the department or role. */
  title: string;
  subtitle?: string;
  ariaLabel: string;
  groups: ShellNavGroup[];
  active: string;
  onSelect: (id: string) => void;
  user: { name: string; role: string };
  onSignOut: () => void;
  /** Top bar: left slot (search / context) and actions (leave, notifications). */
  topLeft?: React.ReactNode;
  topActions?: React.ReactNode;
  /** Extra sidebar footer rows. */
  footerExtra?: React.ReactNode;
  /** Replaces the page the shell shows for its Attendance entry (a department workspace shows the attendance of its own people). */
  attendanceView?: React.ReactNode;
  /** The label of the Meetings entry the shell adds to every menu (default 'Meetings'). */
  meetingsLabel?: string;
  /** Let the page use the full width (wide tables); default keeps the calm 1240px column. */
  wide?: boolean;
  /** No padding or width limit: for a page that fills the whole content area (the Chat page). */
  flush?: boolean;
  /** The "Turn on notifications" banner: true = attendance reminders; 'meetings' = meeting notices (the Managing Director, who does not punch). */
  reminders?: boolean | 'meetings';
  /** HR dashboards: adds CEO Availability below the Notice Board (the HR Recruiter's dashboard). */
  ceoAvailability?: boolean;
  /** The Wallet entry (every employee dashboard); off for the Super Admin, who has no wallet. */
  wallet?: boolean;
  /**
   * Opt-in bottom tab bar for phones and tablets (< 1024px), docs/MOBILE_UI_GUIDELINES.md "Bottom tabs": up to four of this dashboard's pages; the
   * shell adds "More" as the fifth, which opens the menu (everything else stays there). Not shown on a full-screen page (`flush`, the Chat page).
   */
  bottomTabs?: ShellBottomTab[];
  children: React.ReactNode;
}

export interface ShellBottomTab { id: string; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }

/** Phones and tablets: the bottom tab bar (hidden on desktop, while typing in a field, and while the on-screen keyboard is open). */
const BottomTabs: React.FC<{ tabs: ShellBottomTab[]; active: string; onSelect: (id: string) => void }> = ({ tabs, active, onSelect }) => {
  const { open } = useMenu();
  // while someone types, the on-screen keyboard would push the bar over the field: hide it until they leave the field
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
      && !(t instanceof HTMLInputElement && /^(checkbox|radio|button|submit|range|color|file)$/.test(t.type));
    const onIn = (e: FocusEvent) => setTyping(isField(e.target));
    const onOut = () => setTyping(false);
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => { document.removeEventListener('focusin', onIn); document.removeEventListener('focusout', onOut); };
  }, []);
  if (typing) return null;
  const item = (id: string, label: string, Icon: React.ComponentType<{ className?: string }>, current: boolean, onClick: () => void, badge?: number) => (
    <button key={id} type="button" onClick={onClick} aria-current={current ? 'page' : undefined} data-testid={`bottom-tab-${id}`}
      className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[52px] rounded-xl text-[11px] leading-tight ${current ? 'font-extrabold text-blue-700 bg-blue-50' : 'font-semibold text-slate-500'}`}>
      <Icon className="w-5 h-5" aria-hidden="true" />
      <span className="max-w-full truncate px-0.5">{label}</span>
      {badge ? <span className="absolute top-1 left-[calc(50%+6px)] min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold grid place-items-center" aria-label={`${badge} waiting`}>{badge > 99 ? '99+' : badge}</span> : null}
    </button>
  );
  return (
    <nav aria-label="Quick navigation" className="shell-tabbar lg:hidden fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 gap-1 bg-white border-t border-slate-200 px-1.5 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))]">
      {tabs.slice(0, 4).map(t => item(t.id, t.label, t.icon, active === t.id, () => onSelect(t.id), t.badge))}
      {item('more', 'More', Menu, open, toggleMenu)}
    </nav>
  );
};

export const DashboardShell: React.FC<DashboardShellProps> = ({
  title,
  subtitle,
  ariaLabel,
  groups,
  active,
  onSelect,
  user,
  onSignOut,
  topLeft,
  topActions,
  footerExtra,
  meetingsLabel = 'Meetings',
  attendanceView,
  wide = false,
  flush = false,
  reminders = true,
  ceoAvailability = false,
  wallet = true,
  bottomTabs,
  children
}) => {
  // only sections marked collapsible use this; the others are always open as before
  const [closedGroups, setClosedGroups] = useState<Set<string>>(() => new Set());
  // Attendance (Punch In / Out, lunch) is added to every dashboard here; choosing any other page hands the content back to the dashboard
  // (Meetings works the same way)
  // a tapped reminder opens the CRM on /?open=attendance
  const bugAccess = useBugAccess();
  // remembered across a refresh (per person and dashboard), so Meeting Request / Attendance / Bugs stay open instead of returning to the Overview
  const [overlay, setOverlay] = useRememberedOverlay<typeof ATTENDANCE_NAV_ID | typeof MEETINGS_NAV_ID | typeof BUGS_NAV_ID | typeof NOTICES_NAV_ID | typeof CEO_AVAILABILITY_NAV_ID | typeof WALLET_NAV_ID>(OVERLAYS,
    meetingsRequested() ? MEETINGS_NAV_ID : noticeRequested() ? NOTICES_NAV_ID : attendanceRequested() ? ATTENDANCE_NAV_ID : null);
  const noticeUnread = useNoticeUnread();
  // the HR page is only for a dashboard that asks for it (a remembered value from elsewhere is ignored)
  const shownOverlay = (overlay === CEO_AVAILABILITY_NAV_ID && !ceoAvailability) || (overlay === WALLET_NAV_ID && !wallet) ? null : overlay;
  const shownActive = shownOverlay ?? active;
  const tabsShown = !!bottomTabs?.length && !flush;
  // opening another section starts it at the top (the page used to stay scrolled where the previous section was)
  useEffect(() => { window.scrollTo({ top: 0, left: 0 }); }, [shownActive]);
  // the dashboard opened a page by itself (a notification, a link): it takes the content area back
  const firstActive = useRef(true);
  useEffect(() => {
    if (firstActive.current) { firstActive.current = false; return; }
    setOverlay(null);
  }, [active]);
  // attendance reminders: the service worker, and Attendance opening from a reminder (the bell or a tapped notification)
  useStaffReminders(React.useCallback(() => setOverlay(ATTENDANCE_NAV_ID), []), React.useCallback(() => setOverlay(null), []));
  // a meeting notification was clicked: show Meetings (the page opens the meeting)
  useOpenMeetingRequest(React.useCallback(() => setOverlay(MEETINGS_NAV_ID), []));
  // a bug notification was clicked by a developer: show Bugs
  useOpenBugsRequest(React.useCallback(() => setOverlay(BUGS_NAV_ID), []));
  // a notice notification was clicked: show the Notice Board (it opens the notice)
  useOpenNoticeRequest(React.useCallback(() => setOverlay(NOTICES_NAV_ID), []));
  // a wallet notification was clicked: show the Wallet
  useOpenWalletRequest(React.useCallback(() => { if (wallet) setOverlay(WALLET_NAV_ID); }, [wallet]));
  const select = (id: string) => {
    if (id === ATTENDANCE_NAV_ID || id === MEETINGS_NAV_ID || id === BUGS_NAV_ID || id === NOTICES_NAV_ID || id === CEO_AVAILABILITY_NAV_ID || id === WALLET_NAV_ID) { setOverlay(id); return; }
    setOverlay(null);
    onSelect(id);
  };
  // Attendance is the first entry of every dashboard's menu (marking the day is the first thing an employee does): it joins the
  // unlabelled top section (the dashboard entry), or sits in its own section above a menu that starts with a labelled one
  const attendanceItem: ShellNavItem = { id: ATTENDANCE_NAV_ID, label: 'Attendance', icon: Clock3 };
  const meetingsItem: ShellNavItem = { id: MEETINGS_NAV_ID, label: meetingsLabel, icon: CalendarDays };
  const noticesItem: ShellNavItem = { id: NOTICES_NAV_ID, label: 'Notice Board', icon: Megaphone, badge: noticeUnread };
  const walletItem: ShellNavItem = { id: WALLET_NAV_ID, label: 'Wallet', icon: Wallet };
  const ceoAvailabilityItem: ShellNavItem = { id: CEO_AVAILABILITY_NAV_ID, label: 'Managing Director Availability', icon: Crown };
  const shared: ShellNavItem[] = [attendanceItem, meetingsItem, noticesItem, ...(ceoAvailability ? [ceoAvailabilityItem] : []), ...(wallet ? [walletItem] : []), ...(bugAccess?.isDeveloper ? [{ id: BUGS_NAV_ID, label: 'Bugs', icon: Bug }] : [])];
  const navGroups: ShellNavGroup[] = groups[0] && !groups[0].label
    ? [{ ...groups[0], items: [...shared, ...groups[0].items] }, ...groups.slice(1)]
    : [{ items: shared }, ...groups];
  // global search finds this dashboard's own pages (only what this person's menu has) and opens them through select()
  const searchPages: SearchPage[] = navGroups.flatMap(g => g.items.flatMap(it => it.children?.length
    ? it.children.map(c => ({ navId: c.id, label: c.label, group: g.label, parent: it.label }))
    : [{ navId: it.id, label: it.label, group: g.label }]));
  useSearchPages(searchPages, id => { select(id); closeMenu(); });
  const toggleGroup = (label: string) => setClosedGroups(prev => {
    const next = new Set(prev);
    if (next.has(label)) next.delete(label); else next.add(label);
    return next;
  });
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex antialiased">
      <SidebarFrame
        ariaLabel={ariaLabel}
        footer={
          <>
            {footerExtra}
          </>
        }
      >
        <SidebarBrand title={title} subtitle={subtitle} />
        <nav className="flex flex-col gap-5" aria-label={`${ariaLabel} pages`}>
          {navGroups.map((g, i) => (
            <div key={g.label || i} className="flex flex-col gap-0.5">
              {g.label && (g.collapsible
                ? <CollapsibleGroupLabel label={g.label} open={!closedGroups.has(g.label) || g.items.some(it => it.id === shownActive)} onToggle={() => toggleGroup(g.label as string)} controls={`nav-group-${i}`} />
                : <NavGroupLabel>{g.label}</NavGroupLabel>)}
              {/* a closed section renders nothing (a CSS display class would override the hidden attribute) */}
              {!(g.collapsible && g.label && closedGroups.has(g.label) && !g.items.some(it => it.id === shownActive)) && (
              <div id={`nav-group-${i}`} className="flex flex-col gap-0.5">
              {g.items.map(it =>
                it.children?.length ? (
                  <NavParent
                    key={it.id}
                    item={it}
                    active={shownActive}
                    onSelect={id => {
                      select(id);
                      closeMenu();
                    }}
                  />
                ) : (
                <NavButton
                  key={it.id}
                  label={it.label}
                  icon={it.icon}
                  badge={it.badge}
                  count={it.count}
                  active={shownActive === it.id}
                  onClick={() => {
                    select(it.id);
                    closeMenu();
                  }}
                />
                )
              )}
              </div>
              )}
            </div>
          ))}
        </nav>
      </SidebarFrame>
      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar left={topLeft} actions={topActions} user={user} onSignOut={onSignOut} />
        <ScopeBar />
        <main className={`flex-1 min-w-0 w-full ${flush ? '' : `px-4 sm:px-6 lg:px-8 py-5 sm:py-7 ${wide ? '' : 'max-w-[1304px]'}`} ${tabsShown ? 'max-lg:!pb-24' : ''}`}><StaffReminderBanner hidden={!reminders || flush} purpose={reminders === 'meetings' ? 'meetings' : 'attendance'} />{shownOverlay ? <React.Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}>{shownOverlay === MEETINGS_NAV_ID ? <MeetingsPage /> : shownOverlay === BUGS_NAV_ID ? <BugsPage /> : shownOverlay === NOTICES_NAV_ID ? <NoticeBoard /> : shownOverlay === WALLET_NAV_ID ? <WalletPage /> : shownOverlay === CEO_AVAILABILITY_NAV_ID ? <CeoAvailabilityPage /> : attendanceView ?? <AttendancePage />}</React.Suspense> : children}</main>
        {tabsShown && <BottomTabs tabs={bottomTabs!} active={shownActive} onSelect={id => { select(id); closeMenu(); }} />}
      </div>
    </div>
  );
};
