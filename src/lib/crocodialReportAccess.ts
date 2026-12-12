import { useEffect, useState } from 'react';
import type { CrocReportAccess } from '../../shared/contracts';
import { crocReportApi } from './api/crocodialReports';

/**
 * What the signed-in person may open of the Crocodial activity reports (20270502000100): the Operations / Department Head's Export PDF and Send to
 * HR, HR's Crocodial Activity page. The database decides; this only shows or hides the entries, and every data call is checked again. Asked once per
 * person and kept for the session. Before the migration is run (or on any failure) there is simply nothing to open.
 */
const NONE: CrocReportAccess = { submit: false, read: false, scope: null };
const cache = new Map<string, Promise<CrocReportAccess>>();
export function useCrocReportAccess(userId: string | undefined, enabled = true): CrocReportAccess {
  const [access, setAccess] = useState<CrocReportAccess>(NONE);
  useEffect(() => {
    if (!enabled || !userId) { setAccess(NONE); return; }
    let live = true;
    let p = cache.get(userId);
    if (!p) {
      p = crocReportApi.access().catch(() => NONE);
      cache.set(userId, p);
    }
    void p.then(v => { if (live) setAccess(v); });
    return () => { live = false; };
  }, [userId, enabled]);
  return access;
}
