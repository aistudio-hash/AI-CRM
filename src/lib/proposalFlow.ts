import type { BaResearchStatus, ProposalDetail, ProposalInsights } from '../../shared/contracts';
import { businessAssociateApi, quotationsApi } from './api/endpoints';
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
  if (!empty) return first;
  const known = await clientResearch(first);
  // nothing saved about this client: the proposal is made without research
  if (!known.research?.report && !known.requirements) return first;
  return proposalsApi.prepare(quotationId, { insights: draftInsights(known.research?.report?.report, known.requirements) });
}

type Client = { contactId: string | null; customerId: string | null };

/**
 * The client's saved research and requirements: the Business Associate reads them from the contact; every other Sales role from the customer
 * (20270620000100). `error` is true when neither could be read. Never starts a new, paid research run.
 */
export async function clientResearch(p: Client): Promise<{ research: BaResearchStatus | null; requirements: string | null; error: boolean }> {
  if (p.contactId) {
    const [research, contact] = await Promise.all([businessAssociateApi.researchStatus(p.contactId).catch(() => null), businessAssociateApi.contact(p.contactId).catch(() => null)]);
    if (research && contact) return { research, requirements: contact.requirements ?? null, error: false };
  }
  const c = p.customerId ? await quotationsApi.client(p.customerId).catch(() => null) : null;
  if (c) return { research: c.research, requirements: c.requirements, error: false };
  const research = p.contactId ? await businessAssociateApi.researchStatus(p.contactId).catch(() => null) : null;
  return { research, requirements: null, error: !research };
}

/** The insights drafted from the client's saved research and requirements. */
export async function insightsFromResearch(p: Client): Promise<ProposalInsights> {
  const known = await clientResearch(p);
  return draftInsights(known.research?.report?.report, known.requirements);
}

/** The one-step "Finalise Quotation" ending: prepare the proposal from the research and publish it (the database approves the drafted insights). */
export async function publishProposal(quotationId: string): Promise<ProposalDetail> {
  const draft = await prepareProposalDraft(quotationId);
  return proposalsApi.publish(draft.id);
}
