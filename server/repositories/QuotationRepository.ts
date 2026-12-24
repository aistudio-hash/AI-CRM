import type { SupabaseClient } from '@supabase/supabase-js';
import type { BaResearchJob, ClientResearch, ProposalInsights, QuotationClientDetails, QuotationDetail, QuotationList, QuotationWorkflow } from '../../shared/contracts.js';
import { unwrap } from './base.js';

export interface QuotationFileRecord { bucket: string; path: string; provider: string; reference: string; etag: string | null; size: number }
export interface QuotationStoredFile { bucket: string; path: string; provider: string | null; fileName: string }

/** Quotations of every sales role. Who may see, change, approve or send one is decided inside the database functions. */
export class QuotationRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    return unwrap(await this.db.rpc(name, args)) as T;
  }

  // ---- the web flow of every Sales role (20270616000100)
  /** Before the migration is run the database has no such function: the page then keeps the earlier PDF flow. */
  async workflow(): Promise<QuotationWorkflow> {
    const r = await this.db.rpc('quotation_workflow');
    if (r.error && (r.error.code === 'PGRST202' || /Could not find the function/i.test(r.error.message))) return { webProposal: false };
    return unwrap(r) as QuotationWorkflow;
  }
  client(customerId: string) { return this.rpc<QuotationClientDetails>('quotation_client', { p_customer: customerId }); }
  research(customerId: string) { return this.rpc<ClientResearch>('client_research_status', { p_customer: customerId }); }
  researchRequest(customerId: string) { return this.rpc<BaResearchJob>('client_research_request', { p_customer: customerId }); }
  researchCancel(customerId: string) { return this.rpc<BaResearchJob>('client_research_cancel', { p_customer: customerId }); }
  saveInsights(customerId: string, reportId: string, insights: ProposalInsights) {
    return this.rpc<ClientResearch>('client_research_insights_save', { p_customer: customerId, p_report: reportId, p_insights: insights });
  }

  list(filter: Record<string, unknown>, offset: number, limit: number) { return this.rpc<QuotationList>('quotation_list', { p_filter: filter, p_offset: offset, p_limit: limit }); }
  get(id: string) { return this.rpc<QuotationDetail>('quotation_get', { p_id: id }); }
  save(id: string | null, customerId: string | null, data: Record<string, unknown>) { return this.rpc<QuotationDetail>('quotation_save', { p_id: id, p_customer: customerId, p_data: data }); }
  review(id: string) { return this.rpc<QuotationDetail>('quotation_review', { p_id: id }); }
  revise(id: string) { return this.rpc<QuotationDetail>('quotation_revise', { p_id: id }); }
  requestApproval(id: string) { return this.rpc<QuotationDetail>('quotation_request_approval', { p_id: id }); }
  decide(id: string, approve: boolean, note: string | null) { return this.rpc<QuotationDetail>('quotation_decide', { p_id: id, p_approve: approve, p_note: note }); }
  finalizeBegin(id: string) { return this.rpc<QuotationDetail & { departmentId: string; issuedOn: string; pdfPath: string }>('quotation_finalize_begin', { p_id: id }); }
  finalizeRecord(id: string, f: QuotationFileRecord) {
    return this.rpc<QuotationDetail>('quotation_finalize_record', { p_id: id, p_bucket: f.bucket, p_path: f.path, p_provider: f.provider, p_ref: f.reference, p_etag: f.etag, p_size: f.size });
  }
  file(id: string) { return this.rpc<QuotationStoredFile>('quotation_file', { p_id: id }); }
  sendBegin(id: string) { return this.rpc<{ quotation: QuotationDetail; to: string; contactName: string | null }>('quotation_send_begin', { p_id: id }); }
  markSent(id: string, channels: string[], to: string) { return this.rpc<QuotationDetail>('quotation_mark_sent', { p_id: id, p_channels: channels, p_to: to }); }
  sendRelease(id: string) { return this.rpc<null>('quotation_send_release', { p_id: id }); }
  setOutcome(id: string, outcome: string, note: string | null) { return this.rpc<QuotationDetail>('quotation_set_outcome', { p_id: id, p_outcome: outcome, p_note: note }); }
}
