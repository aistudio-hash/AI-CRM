import { useEffect } from 'react';

/**
 * A notification about a synchronised lead or demo (20270327000100) opens the page that shows it:
 *  - the Business Associate: Assigned Leads / Demo Management, on the lead (`ba_contact`) or the demo list (`ba_demo`);
 *  - the Telecaller: My Demos (`tc_lead`, the lead's id).
 * Any dashboard may listen; the one that does not own the page ignores it.
 */
export const OPEN_SYNC_EVENT = 'crm:open-sync';
export interface OpenSyncDetail { audience: 'ba' | 'telecaller'; page: 'assigned-leads' | 'demo-management' | 'demos'; contactId?: string; leadId?: string }

export const openSync = (detail: OpenSyncDetail) => window.dispatchEvent(new CustomEvent<OpenSyncDetail>(OPEN_SYNC_EVENT, { detail }));

/** Where a notification of these entity types goes (null: not a synchronisation notification). */
export function syncTargetOf(n: { type: string; entityType: string | null; entityId: string | null }): OpenSyncDetail | null {
  if (n.entityType === 'ba_contact') return { audience: 'ba', page: n.type === 'BA_DEMO_REQUIRED' ? 'demo-management' : 'assigned-leads', contactId: n.entityId ?? undefined };
  if (n.entityType === 'ba_demo') return { audience: 'ba', page: 'demo-management' };
  if (n.entityType === 'tc_lead') return { audience: 'telecaller', page: 'demos', leadId: n.entityId ?? undefined };
  return null;
}

export function useOpenSyncRequest(audience: OpenSyncDetail['audience'], show: (detail: OpenSyncDetail) => void) {
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<OpenSyncDetail>).detail; if (d.audience === audience) show(d); };
    window.addEventListener(OPEN_SYNC_EVENT, on);
    return () => window.removeEventListener(OPEN_SYNC_EVENT, on);
  }, [audience, show]);
}
