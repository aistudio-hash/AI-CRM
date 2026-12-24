import type { ProposalDetail, ProposalInsights } from '../../shared/contracts';
import { businessAssociateApi } from './api/endpoints';
import { proposalsApi } from './api/proposals';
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
