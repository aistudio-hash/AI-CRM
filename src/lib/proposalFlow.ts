import type { ProposalDetail, ProposalInsights } from '../../shared/contracts';
import { businessAssociateApi } from './api/endpoints';
import { proposalsApi } from './api/proposals';
import { confirmAction } from './feedback/feedbackStore';
import { draftInsights } from './proposalInsights';

/**
 * Creates (or reuses) the proposal of a quotation: the industry's theme, and, the first time, the insights drafted from the stored n8n research and the
 * requirements recorded on the contact (verified points only). Nothing is published here.
 */
export async function prepareProposalDraft(quotationId: string): Promise<ProposalDetail> {
  let first = await proposalsApi.prepare(quotationId, {});
  // a business outside the predefined industries gets a theme designed for its category (the predefined one stays if the AI is unavailable)
  if (first.version === 0 && first.theme?.preset === 'general') first = await proposalsApi.theme(quotationId, 'AI').catch(() => first);
  // research is drafted the first time, and again whenever the proposal still has none (it may have finished after the first draft)
  const i = first.insights ?? {};
  const empty = !i.overview && !['strengths', 'weaknesses', 'opportunities', 'competitors', 'recommendations'].some(k => (i[k as keyof typeof i] as string[] | undefined)?.length);
  if (!first.contactId || !empty) return first;
  return proposalsApi.prepare(quotationId, { insights: await insightsFromResearch(first.contactId) });
}

/** The insights drafted from the client's saved research and requirements (never starts a new, paid research run). */
export async function insightsFromResearch(contactId: string): Promise<ProposalInsights> {
  const [research, contact] = await Promise.all([businessAssociateApi.researchStatus(contactId).catch(() => null), businessAssociateApi.contact(contactId).catch(() => null)]);
  return draftInsights(research?.report?.report, contact?.requirements);
}

/** The one-step "Finalise Quotation" ending: prepare the proposal from the research and publish it (the database approves the drafted insights). */
export async function publishProposal(quotationId: string): Promise<ProposalDetail> {
  const draft = await prepareProposalDraft(quotationId);
  return proposalsApi.publish(draft.id);
}

/** Sending, Sent, Failed or Not sent, for a WhatsApp message's stored status. */
export function whatsAppLabel(status: string): 'Sending' | 'Sent' | 'Failed' | 'Not sent' {
  if (['ACCEPTED', 'DELIVERED', 'READ'].includes(status)) return 'Sent';
  if (status === 'FAILED') return 'Failed';
  return ['SKIPPED', 'DRY_RUN'].includes(status) ? 'Not sent' : 'Sending';
}

/** The published version's own message, when it was already sent: the next click asks first. */
export const whatsAppSent = (p: ProposalDetail) => !!p.whatsapp && p.whatsapp.version === p.version && whatsAppLabel(p.whatsapp.status) === 'Sent';

/** The "Send via WhatsApp" click, the only thing that sends the quotation link. Null when the Business Associate cancels a second sending. */
export async function sendQuotationWhatsApp(p: ProposalDetail): Promise<{ ok: boolean; text: string } | null> {
  const again = whatsAppSent(p);
  if (again && !(await confirmAction({ title: 'Send the quotation again?', description: 'The client already got this quotation on WhatsApp. They will get the message once more.', confirmLabel: 'Send again', cancelLabel: 'Cancel' }))) return null;
  const wa = p.whatsapp;
  // a message still on its way is never queued again
  const r = await proposalsApi.whatsapp(p.id, again || (!!wa && wa.version === p.version && whatsAppLabel(wa.status) !== 'Sending'));
  const label = whatsAppLabel(r.status);
  const why = r.detail ?? (label === 'Sent' || r.delivery.ready ? null : r.delivery.note);
  return { ok: label === 'Sent' || (label === 'Sending' && r.delivery.ready), text: `WhatsApp: ${label}${why ? `. ${why}` : '.'}` };
}
