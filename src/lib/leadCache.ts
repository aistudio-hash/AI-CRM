/**
 * The lead list the older department panels keep in this browser (src/context/LeadStoreContext.tsx): names and phone numbers of inbound
 * leads, in localStorage and in memory. It belongs to the person who is signed in, so signing out forgets it: on a shared computer the
 * next person must not find the previous person's leads in storage or on screen.
 */
export const LEAD_CACHE_KEY = 'unified_crm_leads';
export const LEADS_FORGOTTEN_EVENT = 'crm:leads-forgotten';

/** Removes the stored copy and tells the lead store (if it is mounted) to empty its in-memory list. Never throws. */
export function forgetCachedLeads(): void {
  try {
    localStorage.removeItem(LEAD_CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
  try {
    window.dispatchEvent(new Event(LEADS_FORGOTTEN_EVENT));
  } catch {
    /* not in a browser */
  }
}
