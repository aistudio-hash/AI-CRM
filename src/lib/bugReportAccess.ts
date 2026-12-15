import { useEffect, useState } from 'react';
import type { BugReportAccess } from '../../shared/contracts';
import { bugsApi } from './api/bugs';

/**
 * What the signed-in person may open of the bug reports (20270504000100): HR's Bugs page (read). The database decides; this only shows or hides the
 * entry, and every data call is checked again. Asked once per person and kept for the session. Before the migration is run (or on any failure) there
 * is simply nothing to open.
 */
const NONE: BugReportAccess = { send: false, read: false };
const cache = new Map<string, Promise<BugReportAccess>>();
export function useBugReportAccess(userId: string | undefined, enabled = true): BugReportAccess {
  const [access, setAccess] = useState<BugReportAccess>(NONE);
  useEffect(() => {
    if (!enabled || !userId) { setAccess(NONE); return; }
    let live = true;
    let p = cache.get(userId);
    if (!p) {
      p = bugsApi.reportAccess().catch(() => NONE);
      cache.set(userId, p);
    }
    void p.then(v => { if (live) setAccess(v); });
    return () => { live = false; };
  }, [userId, enabled]);
  return access;
}
