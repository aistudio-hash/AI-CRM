import React, { useEffect } from 'react';
import { useAuth } from './AuthContext';
import { setTheme, themeForUser, toggleTheme, useTheme as useThemeMode, type ThemeMode } from '../lib/theme';

export type { ThemeMode };

/**
 * Light and Dark Mode for the staff CRM (src/lib/theme.ts). Sits inside the AuthProvider: when the signed-in person changes, their own
 * remembered choice is applied, so each person on a shared computer keeps their own theme.
 */
export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => {
    themeForUser(userId);
  }, [userId]);
  return <>{children}</>;
};

/** The theme and the switch (works without the provider too: the theme lives in one small store). */
export const useTheme = () => {
  const theme = useThemeMode();
  return { theme, setTheme, toggleTheme };
};
