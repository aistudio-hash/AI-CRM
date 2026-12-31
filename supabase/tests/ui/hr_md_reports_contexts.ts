// The signed-in HR member of ui_hr_md_reports.test.mjs (the test sets window.__uid before mounting); the rest is the HR shell test's stand-in.
import { useAuth as shellAuth } from './hr_shell_contexts';
export { useLeadStore, useNotifications } from './hr_shell_contexts';
export const useAuth = () => {
  const a = shellAuth();
  return { ...a, user: { ...a.user, id: (window as any).__uid ?? 'u-simran' } };
};
