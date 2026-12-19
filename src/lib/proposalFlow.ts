import type { ProposalDetail, ProposalInsights } from '../../shared/contracts';
import { businessAssociateApi } from './api/endpoints';
import { proposalsApi } from './api/proposals';
import { draftInsights } from './proposalInsights';

/**
 * Creates (or reuses) the proposal of a quotation: the industry's theme, and, the first time, the insights drafted from the stored n8n research and the
 * requirements recorded on the contact (verified points only). Nothing is published here.
 */
export async function prepareProposalDraft(quotationId: string): Promise<ProposalDetail> {
  const first = await proposalsApi.prepare(quotationId, {});
  if (first.version > 0 || !first.contactId) return first;
  const id = first.contactId;
  const [research, contact] = await Promise.all([businessAssociateApi.researchStatus(id).catch(() => null), businessAssociateApi.contact(id).catch(() => null)]);
  const insights: ProposalInsights | null = draftInsights(research?.report?.report, contact?.requirements);
  return insights ? proposalsApi.prepare(quotationId, { insights }) : first;
}

/** The one-step "Finalise Quotation" ending: prepare the proposal from the research and publish it (the database approves the drafted insights). */
export async function publishProposal(quotationId: string): Promise<ProposalDetail> {
  const draft = await prepareProposalDraft(quotationId);
  return proposalsApi.publish(draft.id);
}
