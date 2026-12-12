import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BaAssignedLeadList, BaAssignee, BaHeldHandover, BaClientResearch, BaDigitalProfile, BaResearchJob, BaResearchPitch, BaVideoPrompt, BaResearchStatus, BaDashboardMetrics, TelecallerBaLink, TelecallerDemoList, TelecallerDemoMetrics, TelecallerDemoRow, BaContactDetail, BaContactList, BaDemo, BaHome, BaQuotation, BaQuotationRow, BaScope, BaScopeRow, ServicePrice, TelecallerHandoverDetailsResult, TelecallerLead, TelecallerLeadList, TelecallerAppointoMetrics
} from '../../shared/contracts.js';
import { unwrap } from './base.js';

/** The Business Associate's contacts, quotations, demos, scope documents and leads. Who may do what is decided inside the database functions. */
export class BusinessAssociateRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    return unwrap(await this.db.rpc(name, args)) as T;
  }

  home() { return this.rpc<BaHome>('ba_home'); }

  // ---- Telecaller <-> Business Associate synchronisation (20270327000100)
  assignedLeads(i: { search?: string; temperature?: string; demoStatus?: string; demoOnly?: boolean; page: number; pageSize: number; source?: string; appointo?: string }) {
    const args = { p_search: i.search || null, p_temperature: i.temperature ?? null, p_demo_status: i.demoStatus ?? null, p_demo_only: i.demoOnly ?? false, p_page: i.page, p_page_size: i.pageSize };
    // the request source / Appointo status filters (20270502000200) use their own function, so the list keeps working before that migration is run
    if (i.source || i.appointo) return this.rpc<BaAssignedLeadList>('ba_assigned_leads_by_source', { ...args, p_source: i.source ?? null, p_appointo: i.appointo ?? null });
    return this.rpc<BaAssignedLeadList>('ba_assigned_leads', args);
  }
  metrics() { return this.rpc<BaDashboardMetrics>('ba_dashboard_metrics'); }
  setDemoWorkflowStatus(contactId: string, status: string, note: string | null) { return this.rpc<TelecallerDemoRow>('ba_demo_status_set', { p_contact: contactId, p_status: status, p_note: note }); }
  addDemoSummary(demoId: string, summary: string) { return this.rpc<BaDemo>('ba_demo_summary_add', { p_demo: demoId, p_summary: summary }); }
  touchContact(contactId: string, channel: string, note: string | null) { return this.rpc<{ contactId: string; channel: string }>('ba_contact_touch', { p_contact: contactId, p_channel: channel, p_note: note }); }
  /** The Telecaller's Appointo list (20270426000300); before that migration the older list answers, without the new filters and columns. */
  async telecallerDemos(i: { search?: string; status?: string; page: number; pageSize: number; assignment?: string; baId?: string; from?: string; to?: string }): Promise<TelecallerDemoList> {
    const { data, error } = await this.db.rpc('telecaller_appointo_list', { p_status: i.status ?? null, p_search: i.search || null, p_assignment: i.assignment ?? null,
      p_ba: i.baId ?? null, p_from: i.from ?? null, p_to: i.to ?? null, p_page: i.page, p_page_size: i.pageSize });
    if (!(error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')))) return { ...(unwrap({ data, error }) as TelecallerDemoList), filtersApplied: true };
    const old = await this.rpc<TelecallerDemoList>('telecaller_demos_list', { p_status: i.status ?? null, p_search: i.search || null, p_page: i.page, p_page_size: i.pageSize });
    return { ...old, filtersApplied: !(i.assignment || i.baId || i.from || i.to) };
  }
  telecallerDemoMetrics() { return this.rpc<TelecallerDemoMetrics>('telecaller_demo_metrics'); }
  /** Appointo counts (20270426000300); null before that migration is run. */
  async telecallerAppointoMetrics(): Promise<TelecallerAppointoMetrics | null> {
    const { data, error } = await this.db.rpc('telecaller_appointo_metrics');
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return null;
    return unwrap({ data, error }) as TelecallerAppointoMetrics;
  }
  demoRequired(leadId: string, required: boolean, note: string | null) { return this.rpc<TelecallerDemoRow>('telecaller_lead_demo_required', { p_lead: leadId, p_required: required, p_note: note }); }
  baLinks() { return this.rpc<TelecallerBaLink[]>('telecaller_ba_links_list'); }
  setBaLink(telecallerId: string, baId: string | null) { return this.rpc<{ telecallerId: string; baId: string | null; baName?: string }>('telecaller_ba_link_set', { p_telecaller: telecallerId, p_ba: baId }); }
  assignees() { return this.rpc<BaAssignee[]>('ba_assignees'); }
  heldBySalesExecutives() { return this.rpc<BaHeldHandover[]>('ba_contacts_held_by_sales_executives'); }
  convertLead(leadId: string, assigneeId: string | null, note: string | null) {
    return this.rpc<{ contactId: string; assignedTo: string; assigneeName: string }>('telecaller_lead_convert', { p_lead: leadId, p_assignee: assigneeId, p_note: note });
  }
  handoverDetails(leadId: string, website: string | null, instagram: string | null, requirements: string | null) {
    return this.rpc<TelecallerHandoverDetailsResult>('telecaller_lead_handover_details', { p_lead: leadId, p_website: website, p_instagram: instagram, p_requirements: requirements });
  }
  reassign(contactId: string, assigneeId: string, reason: string | null) {
    return this.rpc<{ contactId: string; assignedTo: string }>('ba_contact_reassign', { p_contact: contactId, p_assignee: assigneeId, p_reason: reason });
  }

  contacts(i: { search?: string; stage?: string; filter?: string; page: number; pageSize: number }) {
    return this.rpc<BaContactList>('ba_contacts_list', { p_search: i.search || null, p_stage: i.stage ?? null, p_page: i.page, p_page_size: i.pageSize, p_filter: i.filter ?? null });
  }
  logContact(id: string, channel: string, note: string | null) { return this.rpc<BaContactDetail>('ba_contact_log', { p_id: id, p_channel: channel, p_note: note }); }
  contact(id: string) { return this.rpc<BaContactDetail>('ba_contact_get', { p_id: id }); }
  updateContact(id: string, fields: Record<string, unknown>) { return this.rpc<BaContactDetail>('ba_contact_update', { p_id: id, p_fields: fields }); }
  addNote(id: string, note: string) { return this.rpc<{ ok: true }>('ba_contact_note_add', { p_id: id, p_note: note }); }

  prices() { return this.rpc<ServicePrice[]>('service_prices_list'); }
  savePrice(code: string, i: { unitLabel: string; unitPrice: number; gstRate: number; maxDiscountPct: number; isActive: boolean }) {
    return this.rpc<{ serviceCode: string; unitPrice: number }>('service_price_save', { p_code: code, p_unit_label: i.unitLabel, p_unit_price: i.unitPrice, p_gst_rate: i.gstRate, p_max_discount: i.maxDiscountPct, p_active: i.isActive });
  }

  quotations(contactId?: string) { return this.rpc<BaQuotationRow[]>('ba_quotations_list', { p_contact: contactId ?? null }); }
  quotation(id: string) { return this.rpc<BaQuotation>('ba_quotation_get', { p_id: id }); }
  saveQuotation(id: string | null, contactId: string | null, data: Record<string, unknown>) { return this.rpc<BaQuotation>('ba_quotation_save', { p_id: id, p_contact: contactId, p_data: data }); }
  reviewQuotation(id: string) { return this.rpc<BaQuotation>('ba_quotation_review', { p_id: id }); }
  reviseQuotation(id: string) { return this.rpc<BaQuotation>('ba_quotation_revise', { p_id: id }); }
  finalizeQuotationBegin(id: string) { return this.rpc<BaQuotation & { departmentId: string; issuedOn: string }>('ba_quotation_finalize_begin', { p_id: id }); }
  finalizeQuotationRecord(id: string, f: FileRecord) { return this.rpc<BaQuotation>('ba_quotation_finalize_record', fileArgs(id, f)); }
  quotationFile(id: string) { return this.rpc<StoredFile>('ba_quotation_file', { p_id: id }); }

  demos(q: { from?: string; to?: string; status?: string; contactId?: string }) {
    return this.rpc<BaDemo[]>('ba_demos_list', { p_from: q.from ?? null, p_to: q.to ?? null, p_status: q.status ?? null, p_contact: q.contactId ?? null });
  }
  saveDemo(id: string | null, contactId: string | null, data: Record<string, unknown>) { return this.rpc<BaDemo>('ba_demo_save', { p_id: id, p_contact: contactId, p_data: data }); }
  demoStatus(id: string, status: string, feedback?: string | null, followUp?: string | null) {
    return this.rpc<BaDemo>('ba_demo_status', { p_id: id, p_status: status, p_feedback: feedback ?? null, p_follow_up: followUp ?? null });
  }

  // client research (web): the last stored result, read only (the web research itself now runs in the research worker)
  researchLatest(contactId: string) { return this.rpc<BaClientResearch | null>('ba_research_latest', { p_contact: contactId }); }

  // Digital Profile (website and social checks)
  digitalProfileBegin(contactId: string) { return this.rpc<DigitalProfileBegin>('ba_digital_profile_begin', { p_contact: contactId }); }
  digitalProfileRecord(contactId: string, r: { website: string | null; source: string | null; analysis: unknown; social: unknown }) {
    return this.rpc<BaDigitalProfile>('ba_digital_profile_record', { p_contact: contactId, p_website: r.website, p_source: r.source, p_analysis: r.analysis, p_social: r.social });
  }
  digitalProfileLatest(contactId: string) { return this.rpc<BaDigitalProfile | null>('ba_digital_profile_latest', { p_contact: contactId }); }
  researchRequest(contactId: string) { return this.rpc<BaResearchJob>('ba_research_request', { p_contact: contactId }); }
  researchRetry(contactId: string) { return this.rpc<BaResearchJob>('ba_research_retry', { p_contact: contactId }); }
  researchCancel(contactId: string) { return this.rpc<BaResearchJob>('ba_research_cancel', { p_contact: contactId }); }
  researchStatus(contactId: string) { return this.rpc<BaResearchStatus>('ba_research_status', { p_contact: contactId }); }
  researchPitch(contactId: string) { return this.rpc<BaResearchPitch | null>('ba_research_pitch_get', { p_contact: contactId }); }
  saveResearchPitch(contactId: string, reportId: string | null, body: string) { return this.rpc<BaResearchPitch>('ba_research_pitch_save', { p_contact: contactId, p_report: reportId, p_body: body }); }
  videoPrompts(contactId: string) { return this.rpc<BaVideoPrompt[]>('ba_video_prompt_list', { p_contact: contactId }); }
  async saveVideoPrompt(contactId: string, reportId: string | null, language: string, settings: Record<string, unknown>, body: string, requestKey?: string) {
    const args = { p_contact: contactId, p_report: reportId, p_language: language, p_settings: settings, p_body: body };
    if (!requestKey) return this.rpc<BaVideoPrompt>('ba_video_prompt_save', args);
    const r = await this.db.rpc('ba_video_prompt_save', { ...args, p_request_key: requestKey });
    // before 20270420000200 runs the keyed save does not exist: save without the retry guard
    if (r.error && (r.error.code === 'PGRST202' || /Could not find the function/i.test(r.error.message || ''))) return this.rpc<BaVideoPrompt>('ba_video_prompt_save', args);
    return unwrap(r) as BaVideoPrompt;
  }
  deleteVideoPrompt(id: string) { return this.rpc<null>('ba_video_prompt_delete', { p_id: id }); }

  scopeContext(contactId: string) { return this.rpc<ScopeContext>('ba_scope_context', { p_contact: contactId }); }
  scopes(contactId: string) { return this.rpc<BaScopeRow[]>('ba_scope_list', { p_contact: contactId }); }
  scope(id: string) { return this.rpc<BaScope>('ba_scope_get', { p_id: id }); }
  saveScope(id: string | null, contactId: string | null, data: Record<string, unknown>) { return this.rpc<BaScope>('ba_scope_save', { p_id: id, p_contact: contactId, p_data: data }); }
  reviewScope(id: string) { return this.rpc<BaScope>('ba_scope_review', { p_id: id }); }
  finalizeScopeBegin(id: string) { return this.rpc<BaScope & { departmentId: string; issuedOn: string; serviceNames: Record<string, string>; client: { name: string; company: string | null } }>('ba_scope_finalize_begin', { p_id: id }); }
  finalizeScopeRecord(id: string, f: FileRecord) { return this.rpc<BaScope>('ba_scope_finalize_record', fileArgs(id, f)); }
  scopeFile(id: string) { return this.rpc<StoredFile>('ba_scope_file', { p_id: id }); }

  leads(i: { search?: string; temperature?: string; callStatus?: string; source?: string; page: number; pageSize: number }) {
    return this.rpc<TelecallerLeadList>('ba_leads_list', { p_search: i.search || null, p_temperature: i.temperature ?? null, p_call_status: i.callStatus ?? null, p_source: i.source || null, p_page: i.page, p_page_size: i.pageSize });
  }
  lead(id: string) { return this.rpc<TelecallerLead>('ba_lead_get', { p_id: id }); }
  saveLead(id: string | null, fields: Record<string, unknown>, services: string[] | null, temperature: string, callStatus: string) {
    return this.rpc<TelecallerLead>('ba_lead_save', { p_id: id, p_fields: fields, p_services: services, p_temperature: temperature, p_call_status: callStatus });
  }
}

export interface FileRecord { bucket: string; path: string; provider: string; reference: string; etag: string | null; size: number }
export interface StoredFile { bucket: string; path: string; provider: string | null; fileName: string }
const fileArgs = (id: string, f: FileRecord) => ({ p_id: id, p_bucket: f.bucket, p_path: f.path, p_provider: f.provider, p_ref: f.reference, p_etag: f.etag, p_size: f.size });

export interface DigitalProfileBegin {
  business: string | null;
  city: string | null;
  scopeWebsite: string | null;
  researchWebsite: string | null;
  researchSources: { url: string; title?: string }[];
}
export interface ScopeContext {
  contactId: string;
  client: { name: string; company: string | null; address: string | null; city: string | null; businessCategory: string | null; leadSource: string | null; notes: string | null };
  requirements: string | null;
  profile: Record<string, string>;
  services: { code: string; name: string; category: string }[];
  catalogue: { code: string; name: string; category: string }[];
  communicationNotes: string[];
  quotation: { number: string; revision: number; total: number; gstApplicable: boolean; services: string[] } | null;
  demos: { title: string; status: string; feedback: string | null; followUpNotes: string | null }[];
  previousVersions: { version: number; status: string }[];
}
