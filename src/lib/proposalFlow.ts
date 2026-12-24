import type { BaResearchStatus, ClientResearch, ProposalDetail, ProposalInsights } from '../../shared/contracts';
import { businessAssociateApi, quotationClientsApi } from './api/endpoints';
import { proposalsApi } from './api/proposals';
import { draftInsights } from './proposalInsights';

/**
 * Creates (or reuses) the proposal of a quotation: the industry's theme, and, the first time, the insights drafted from the stored n8n research and the
 * requirements recorded on the client (verified points only). Nothing is published here.
 */
export async function prepareProposalDraft(quotationId: string): Promise<ProposalDetail> {
  let first = await proposalsApi.prepare(quotationId, {});
  // a business outside the predefined industries gets a theme designed for its category (the predefined one stays if the AI is unavailable)
  if (first.version === 0 && first.theme?.preset === 'general') first = await proposalsApi.theme(quotationId, 'AI').catch(() => first);
  // research is drafted the first time, and again whenever the proposal still has none (it may have finished after the first draft)
  const i = first.insights ?? {};
  const empty = !i.overview && !['strengths', 'weaknesses', 'opportunities', 'competitors', 'recommendations'].some(k => (i[k as keyof typeof i] as string[] | undefined)?.length);
  if ((!first.customerId && !first.contactId) || !empty) return first;
  return proposalsApi.prepare(quotationId, { insights: await insightsFromResearch(first) });
}

type ResearchOwner = { customerId?: string | null; contactId?: string | null };

/**
 * The client's saved research (never starts a new, paid run). It belongs to the client (20270616000100); a database without that migration still has
 * it on the Business Associate's contact.
 */
export async function savedResearch({ customerId, contactId }: ResearchOwner): Promise<ClientResearch> {
  try {
    if (customerId) return await quotationClientsApi.research(customerId);
  } catch (err) {
    if (!contactId) throw err;
  }
  const [status, contact] = contactId
    ? await Promise.all([businessAssociateApi.researchStatus(contactId), businessAssociateApi.contact(contactId).catch(() => null)])
    : [{ job: null, report: null } as BaResearchStatus, null];
  return { ...status, insights: null, insightsUpdatedAt: null, insightsUpdatedBy: null, requirements: contact?.requirements ?? null };
}

/** What the proposal says about the business: the points a person reviewed for this research, else a draft from the report's verified items. */
export async function insightsFromResearch(owner: ResearchOwner): Promise<ProposalInsights> {
  const r = await savedResearch(owner).catch(() => null);
  return r?.insights ?? draftInsights(r?.report?.report, r?.requirements);
}

/** The one-step "Finalise Quotation" ending: prepare the proposal from the research and publish it (the database approves the drafted insights). */
export async function publishProposal(quotationId: string): Promise<ProposalDetail> {
  const draft = await prepareProposalDraft(quotationId);
  return proposalsApi.publish(draft.id);
}
