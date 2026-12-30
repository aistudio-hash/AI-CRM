/** A notification about a lead (a follow-up that is due) opens that lead over whatever screen the person is on (OpenLeadHost.tsx). */
export const OPEN_LEAD_EVENT = 'crm:open-lead';
export const openLead = (id: string) => { window.dispatchEvent(new CustomEvent<string>(OPEN_LEAD_EVENT, { detail: id })); };
