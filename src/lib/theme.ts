import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

/**
 * Colour themes (docs/MOBILE_UI_GUIDELINES.md, "Colour themes"). The theme is html[data-theme]: every colour class reads a CSS variable
 * that each theme sets (tailwind.config.js), so switching updates the whole CRM at once. html.dark marks the dark themes and
 * html.nav-light the light themes with a light sidebar.
 *
 * The sun / moon button switches between the person's light theme and their dark theme; the theme picker chooses which ones. The choice
 * is kept in this browser per signed-in person (`amuwa.theme.<user id>`, plus `.light` / `.dark` for the theme the switch goes back to),
 * so one person's choice never changes another's on a shared computer, and the last choice made here (`amuwa_theme_mode`) is used
 * before anyone is signed in (the sign-in screen, the first paint). Nothing is stored on the server.
 */
export type ThemeId = 'light' | 'classic' | 'forest' | 'royal' | 'blush' | 'dark' | 'midnight' | 'charcoal' | 'plum';
export type ThemeScheme = 'light' | 'dark';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  scheme: ThemeScheme;
  /** the light themes whose sidebar is light (index.css, "Light sidebar") */
  lightNav?: boolean;
  /** page, sidebar and primary colour, for the swatch in the picker */
  swatch: [string, string, string];
  /** the bar colour of the installed app and the phone's browser */
  bar: string;
}

export const THEMES: ThemeInfo[] = [
  { id: 'light', name: 'Cream & Orange', scheme: 'light', lightNav: true, swatch: ['#FFFBDC', '#FFF9E8', '#FF8237'], bar: '#FFF9E8' },
  { id: 'classic', name: 'Classic Navy', scheme: 'light', swatch: ['#F4F6FA', '#0B1836', '#2556F0'], bar: '#0B1836' },
  { id: 'forest', name: 'Forest Green', scheme: 'light', swatch: ['#F5F7F3', '#15291F', '#3C7A4E'], bar: '#15291F' },
  { id: 'royal', name: 'Royal Purple', scheme: 'light', lightNav: true, swatch: ['#F7F5FC', '#FBFAFF', '#7C3AED'], bar: '#FBFAFF' },
  { id: 'blush', name: 'Blush Pink', scheme: 'light', lightNav: true, swatch: ['#FFF1F5', '#FFF9FB', '#FCC1D5'], bar: '#FFF9FB' },
  { id: 'dark', name: 'Premium Blue', scheme: 'dark', swatch: ['#0B1220', '#101B30', '#2563EB'], bar: '#101B30' },
  { id: 'midnight', name: 'Midnight Green', scheme: 'dark', swatch: ['#0B120E', '#0E1A12', '#2F8F55'], bar: '#0E1A12' },
  { id: 'charcoal', name: 'Charcoal Orange', scheme: 'dark', swatch: ['#111111', '#161616', '#FF8237'], bar: '#161616' },
  { id: 'plum', name: 'Deep Plum', scheme: 'dark', swatch: ['#120E1A', '#171122', '#7C3AED'], bar: '#171122' }
];

// the themes used until a person chooses their own: Royal Purple, and Midnight Green for the dark side of the sun / moon switch
const DEFAULT: Record<ThemeScheme, ThemeId> = { light: 'royal', dark: 'midnight' };
const LAST_KEY = 'amuwa_theme_mode';
const userKey = (userId: string) => `amuwa.theme.${userId}`;

const info = (id: ThemeId) => THEMES.find(t => t.id === id) as ThemeInfo;
// 'bright' is the old name of the light theme
const parse = (v: string | null): ThemeId | null => (v === 'bright' ? 'light' : THEMES.some(t => t.id === v) ? (v as ThemeId) : null);
const read = (key: string): ThemeId | null => {
  try {
    return parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
const store = (key: string, id: ThemeId) => {
  try {
    localStorage.setItem(key, id);
  } catch {
    // private browsing or a full storage: the theme still switches, it is only not remembered
  }
};

let current: ThemeId = DEFAULT.light;
let signedIn: string | null = null;
const listeners = new Set<() => void>();

function paint(id: ThemeId) {
  const html = document.documentElement;
  const t = info(id);
  html.dataset.theme = id;
  html.classList.toggle('dark', t.scheme === 'dark');
  html.classList.toggle('nav-light', !!t.lightNav);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bar);
}

function apply(id: ThemeId, animate: boolean) {
  current = id;
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  const update = () => {
    paint(id);
    listeners.forEach(l => l());
  };
  // Switching: one smooth crossfade of the whole screen. The browser takes a picture of the screen before and after the switch and
  // fades one into the other on the graphics card (the View Transitions API), so a big page switches as smoothly as a small one. Fading
  // every element's own colours instead stuttered on long pages and phones, and shadows and gradients jumped while the rest faded.
  // Not on the first paint, not for people who ask for less motion, and in a browser without View Transitions the switch is instant.
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!animate || reduced || typeof document.startViewTransition !== 'function') {
    update();
    return;
  }
  // while switching, the elements' own colour transitions are off (index.css), so the "after" picture is already in the new colours
  html.classList.add('theme-switching');
  const done = () => html.classList.remove('theme-switching');
  try {
    // flushSync: the buttons that show the theme (the sun / moon, the tick in the picker) are redrawn before the "after" picture
    const transition = document.startViewTransition(() => flushSync(update));
    // skipped (the tab is hidden, another switch started): the theme is still applied, there is only no fade
    transition.ready.catch(() => undefined);
    transition.finished.then(done, done);
  } catch {
    done();
    update();
  }
}

/** Before the first render: the last theme used in this browser (the default light theme when there is none). */
export function initTheme(): void {
  apply(read(LAST_KEY) ?? DEFAULT.light, false);
  // printouts (an invoice, a report) are always in the default light theme
  window.addEventListener('beforeprint', () => paint(DEFAULT.light));
  window.addEventListener('afterprint', () => paint(current));
}

/** The signed-in person changed (sign-in, sign-out, another account): use their own choice. */
export function themeForUser(userId: string | null): void {
  if (userId === signedIn) return;
  signedIn = userId;
  if (userId) {
    const own = read(userKey(userId));
    if (own && own !== current) apply(own, false);
  }
}

export function setTheme(id: ThemeId): void {
  const scheme = info(id).scheme;
  for (const key of signedIn ? [userKey(signedIn), LAST_KEY] : [LAST_KEY]) {
    store(key, id);
    store(`${key}.${scheme}`, id);
  }
  if (id !== current) apply(id, true);
}

/** The sun / moon button: the person's dark theme from a light one, their light theme from a dark one. */
export function toggleTheme(): void {
  const to: ThemeScheme = info(current).scheme === 'dark' ? 'light' : 'dark';
  const key = signedIn ? userKey(signedIn) : LAST_KEY;
  setTheme(read(`${key}.${to}`) ?? read(`${LAST_KEY}.${to}`) ?? DEFAULT[to]);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The current theme, re-rendering when it changes. */
export function useTheme(): ThemeId {
  return useSyncExternalStore(subscribe, () => current, () => DEFAULT.light);
}

/** Whether the current theme is a dark one. */
export const isDarkTheme = (id: ThemeId) => info(id).scheme === 'dark';
