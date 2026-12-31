import { useEffect, useState } from 'react';
import { hrMdReportsApi } from './api/hrMdReports';

/**
 * Whether the signed-in HR member may send reports to the Super Admin (20270719000100): only the one named for it (Simran Kumari). The database
 * decides; this only shows the menu entry, and every call is checked again. Asked once per person and session.
 */
const cache = new Map<string, Promise<boolean>>();
export function useHrMdReportSender(userId: string | undefined, enabled: boolean): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (!enabled || !userId) { setAllowed(false); return; }
    let live = true;
    let p = cache.get(userId);
    if (!p) {
      p = hrMdReportsApi.access().then(a => a.canSend === true, () => { cache.delete(userId); return false; });
      cache.set(userId, p);
    }
    void p.then(v => { if (live) setAllowed(v); });
    return () => { live = false; };
  }, [userId, enabled]);
  return allowed;
}
