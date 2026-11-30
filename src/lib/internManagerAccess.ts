import { useEffect, useState } from 'react';
import { internshipsApi } from './api/internships';

/**
 * Whether the signed-in HR member may use Intern management (20270320000100): only the HR members named for it (Payal Chinchghare). The database
 * decides (hr_intern_access); this only shows the extra controls, and every data call is checked again. Asked once per person and session.
 */
const cache = new Map<string, Promise<boolean>>();
/** true / false once known; null while the database is asked. */
export function useInternManagerAccess(userId: string | undefined, enabled: boolean): boolean | null {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled || !userId) { setAllowed(false); return; }
    let live = true;
    let p = cache.get(userId);
    if (!p) {
      p = internshipsApi.access().then(a => a.allowed, () => false);
      cache.set(userId, p);
    }
    void p.then(v => { if (live) setAllowed(v); });
    return () => { live = false; };
  }, [userId, enabled]);
  return allowed;
}
