import { useCallback, useEffect, useState } from 'react';
import type { NegotiationMessage, NegotiationStatus } from '../../../shared/contracts';

/** Negotiations (20270607000200): the words both sides see, and the event a notification uses to open one. */
export const NEGOTIATION_STATUS: Record<NegotiationStatus, [string, string]> = {
  NEW_REQUEST: ['New request', 'bg-amber-50 text-amber-800 ring-amber-200'],
  UNDER_REVIEW: ['Under review', 'bg-blue-50 text-blue-700 ring-blue-200'],
  COUNTER_SENT: ['Counteroffer sent', 'bg-violet-50 text-violet-700 ring-violet-200'],
  ACCEPTED: ['Accepted', 'bg-emerald-50 text-emerald-700 ring-emerald-200'],
  DECLINED: ['Declined', 'bg-rose-50 text-rose-700 ring-rose-200']
};
export const isWaiting = (s: NegotiationStatus) => s === 'NEW_REQUEST' || s === 'UNDER_REVIEW';
/** What a line of the conversation did, before its amount. */
export const MESSAGE_LABEL: Record<NegotiationMessage['kind'], string | null> = {
  REQUEST: 'Requested a new price', MESSAGE: null, COUNTER: 'Revised offer', ACCEPT: 'Requested price approved', DECLINE: 'Request declined',
  REVISION: 'Quotation revised', CLIENT_ACCEPT: 'Proposal accepted'
};
export const NEGOTIATION_NOTIFICATIONS = ['PROPOSAL_CHANGES_REQUESTED', 'NEGOTIATION_MESSAGE', 'PROPOSAL_ACCEPTED'];

const OPEN_NEGOTIATION_EVENT = 'crm:open-negotiation';
let pending: string | null = null;
/** A notification opens the Negotiations tab on the quotation it is about. */
export const openNegotiation = (quotationId: string) => { pending = quotationId; window.dispatchEvent(new Event(OPEN_NEGOTIATION_EVENT)); };
/** The page takes what was asked for when it opens (once). */
export const takePendingNegotiation = (): string | null => { const p = pending; pending = null; return p; };
export function useOpenNegotiationRequest(show: () => void) {
  useEffect(() => {
    window.addEventListener(OPEN_NEGOTIATION_EVENT, show);
    return () => window.removeEventListener(OPEN_NEGOTIATION_EVENT, show);
  }, [show]);
}
/** For the dashboards with one Quotations page: a negotiation notice opens it (`show`) on the quotation it is about; forgotten when the page is left. */
export function useNegotiationPage(active: boolean, show: () => void): { negotiationFor?: string; key: number } {
  const [asked, setAsked] = useState<{ negotiationFor?: string; key: number }>({ key: 0 });
  useOpenNegotiationRequest(useCallback(() => { const id = takePendingNegotiation() ?? undefined; setAsked(a => ({ negotiationFor: id, key: a.key + 1 })); show(); }, [show]));
  useEffect(() => { if (!active) setAsked(a => (a.negotiationFor ? { key: a.key } : a)); }, [active]);
  return asked;
}
