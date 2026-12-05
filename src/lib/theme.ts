import { useSyncExternalStore } from 'react';

/**
 * Light and Dark Mode (docs/MOBILE_UI_GUIDELINES.md, "Light and Dark Mode"). The theme is html[data-theme]: every colour class reads a CSS
 * variable that has a light and a dark value (tailwind.config.js), so switching updates the whole CRM at once.
 *
 * The choice is kept in this browser per signed-in person (`amuwa.theme.<user id>`), so one person's choice never changes another's on a
 * shared computer, plus the last choice made here (`amuwa_theme_mode`), used before anyone is signed in (the sign-in screen, the first
 * paint). Nothing is stored on the server.
 */
export type ThemeMode = 'light' | 'dark';

const LAST_KEY = 'amuwa_theme_mode';
const userKey = (userId: string) => `amuwa.theme.${userId}`;
// the bar colour of the installed app and the phone's browser, per theme
const BAR = { light: '#15291F', dark: '#0E1A12' } as const;

const parse = (v: string | null): ThemeMode | null => (v === 'dark' ? 'dark' : v === 'light' || v === 'bright' ? 'light' : null);
const read = (key: string): ThemeMode | null => {
  try {
    return parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
const store = (key: string, mode: ThemeMode) => {
  try {
    localStorage.setItem(key, mode);
  } catch {
    // private browsing or a full storage: the theme still switches, it is only not remembered
  }
};

let current: ThemeMode = 'light';
let signedIn: string | null = null;
const listeners = new Set<() => void>();

function apply(mode: ThemeMode, animate: boolean) {
  current = mode;
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  // a short colour fade while switching (not on the first paint, and not for people who ask for less motion)
  if (animate && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    html.classList.add('theme-switching');
    window.setTimeout(() => html.classList.remove('theme-switching'), 320);
  }
  html.dataset.theme = mode;
  html.classList.toggle('dark', mode === 'dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[mode]);
  listeners.forEach(l => l());
}

/** Before the first render: the last theme used in this browser (Light Mode when there is none). */
export function initTheme(): void {
  apply(read(LAST_KEY) ?? 'light', false);
  // printouts (an invoice, a report) are always in Light Mode
  window.addEventListener('beforeprint', () => (document.documentElement.dataset.theme = 'light'));
  window.addEventListener('afterprint', () => (document.documentElement.dataset.theme = current));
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

export function setTheme(mode: ThemeMode): void {
  if (signedIn) store(userKey(signedIn), mode);
  store(LAST_KEY, mode);
  if (mode !== current) apply(mode, true);
}

export const toggleTheme = () => setTheme(current === 'dark' ? 'light' : 'dark');

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The current theme, re-rendering when it changes. */
export function useTheme(): ThemeMode {
  return useSyncExternalStore(subscribe, () => current, () => 'light');
}
