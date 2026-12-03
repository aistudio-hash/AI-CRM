/** A notification about a forwarded Design Studio weekly report asks for it; the page that shows it takes it once (20270327000100). */
let pending: string | null = null;
export const DSW_OPEN_EVENT = 'crm:open-dsw-forward';
export const requestDswForward = (id: string | null) => { pending = id; window.dispatchEvent(new CustomEvent(DSW_OPEN_EVENT, { detail: id })); };
export const peekDswForward = () => pending;
export const takeDswForward = () => { const p = pending; pending = null; return p; };
