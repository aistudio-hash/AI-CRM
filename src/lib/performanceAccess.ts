import { useEffect, useState } from 'react';
import { perfApi } from './api/employeePerformance';

/** Whether the signed-in person is HR for the Employee Performance reports (20270507000100). The database decides; this only shows or hides the entry. Before the migration is run (or on any failure) there is nothing to open. */
const cache = new Map<string, Promise<boolean>>();
export function usePerformanceAccess(userId: string | undefined, enabled = true): boolean {
  const [hr, setHr] = useState(false);
  useEffect(() => {
    if (!enabled || !userId) { setHr(false); return; }
    let live = true;
    let p = cache.get(userId);
    if (!p) { p = perfApi.access().then(a => !!a.hr).catch(() => false); cache.set(userId, p); }
    void p.then(v => { if (live) setHr(v); });
    return () => { live = false; };
  }, [userId, enabled]);
  return hr;
}
