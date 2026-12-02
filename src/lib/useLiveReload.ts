import { useEffect, useRef } from 'react';
import { listenToTables } from './realtimeShared';

/**
 * Reload a screen's data when something it shows may have changed, without a timer and without a page refresh:
 *  - a row of the given tables this user may see changes (Supabase Realtime through the shared channel, RLS-filtered),
 *  - something changes in this tab (`localEvents`, e.g. a button that just saved),
 *  - the tab is shown again, the window gets focus, or the network comes back (that is how a dropped connection catches up).
 * Several triggers close together become one reload. Without Realtime (no Supabase client) the other triggers still work.
 */
export function useLiveReload(reload: () => void, tables: readonly string[], localEvents: readonly string[] = []) {
  const cb = useRef(reload);
  cb.current = reload;
  const key = `${tables.join(',')}|${localEvents.join(',')}`;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => cb.current(), 400);
    };
    const whenVisible = () => { if (document.visibilityState === 'visible') fire(); };
    localEvents.forEach(e => window.addEventListener(e, fire));
    window.addEventListener('focus', whenVisible);
    window.addEventListener('online', fire);
    document.addEventListener('visibilitychange', whenVisible);
    let stop: () => void = () => undefined;
    try { stop = listenToTables(tables, fire); } catch { /* without Realtime it still reloads when shown again */ }
    return () => {
      clearTimeout(timer);
      localEvents.forEach(e => window.removeEventListener(e, fire));
      window.removeEventListener('focus', whenVisible);
      window.removeEventListener('online', fire);
      document.removeEventListener('visibilitychange', whenVisible);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
