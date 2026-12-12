import { useEffect } from 'react';

/**
 * A notification about a synchronised lead or demo (20270327000100) opens the page that shows it:
 *  - the Business Associate: Assigned Leads / Demo Management, on the lead (`ba_contact`) or the demo list (`ba_demo`);
 *  - the Telecaller: My Demos (`tc_lead`, the lead's id);
 *  - the Sales Executive: Appointo › My appointments (`se_lead`, the lead's id; 20270502000200).
 * Any dashboard may listen; the one that does not own the page ignores it.
 */
export const OPEN_SYNC_EVENT = 'crm:open-sync';
/** 'any': a demo notification (ba_demo) goes to whoever received it: the Business Associate or the Telecaller who booked it. */
export interface OpenSyncDetail { audience: 'ba' | 'telecaller' | 'any'; page: 'assigned-leads' | 'demo-management' | 'demos' | 'appointments'; contactId?: string; leadId?: string }

export const openSync = (detail: OpenSyncDetail) => window.dispatchEvent(new CustomEvent<OpenSyncDetail>(OPEN_SYNC_EVENT, { detail }));

/** Where a notification of these entity types goes (null: not a synchronisation notification). */
export function syncTargetOf(n: { type: string; entityType: string | null; entityId: string | null }): OpenSyncDetail | null {
  if (n.entityType === 'ba_contact') return { audience: 'ba', page: n.type === 'BA_DEMO_REQUIRED' ? 'demo-management' : 'assigned-leads', contactId: n.entityId ?? undefined };
  if (n.entityType === 'ba_demo') return { audience: 'any', page: 'demo-management' };
  if (n.entityType === 'tc_lead') return { audience: 'telecaller', page: 'demos', leadId: n.entityId ?? undefined };
  if (n.entityType === 'se_lead') return { audience: 'ba', page: 'appointments', leadId: n.entityId ?? undefined };
  return null;
}

export function useOpenSyncRequest(audience: 'ba' | 'telecaller', show: (detail: OpenSyncDetail) => void) {
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<OpenSyncDetail>).detail; if (d.audience === audience || d.audience === 'any') show(d); };
    window.addEventListener(OPEN_SYNC_EVENT, on);
    return () => window.removeEventListener(OPEN_SYNC_EVENT, on);
  }, [audience, show]);
}
