import { useEffect, useState } from 'react';
import type { DswAccess } from '../../shared/contracts';
import { dswApi } from './api/designStudioWeekly';

/**
 * What the signed-in person may open of the Amuwa Design Studio weekly reports (20270327000100): the Department Head's Weekly Reports, HR's
 * Department Weekly Reports (the HR members named for it), the Super Admin's. The database decides; this only shows or hides the entries, and
 * every data call is checked again. Asked once per person and kept for the session.
 */
const NONE: DswAccess = { head: false, hr: false, superAdmin: false, department: null };
const cache = new Map<string, Promise<DswAccess>>();
export function useDswAccess(userId: string | undefined, enabled = true): DswAccess {
  const [access, setAccess] = useState<DswAccess>(NONE);
  useEffect(() => {
    if (!enabled || !userId) { setAccess(NONE); return; }
    let live = true;
    let p = cache.get(userId);
    if (!p) {
      p = dswApi.access().catch(() => NONE);
      cache.set(userId, p);
    }
    void p.then(v => { if (live) setAccess(v); });
    return () => { live = false; };
  }, [userId, enabled]);
  return access;
}
