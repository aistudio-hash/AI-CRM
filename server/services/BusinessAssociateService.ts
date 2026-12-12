import { z } from 'zod';
import type {
  BaAssignedLeadList, BaAssignee, BaHeldHandover, BaClientResearch, BaDigitalProfile, BaResearchJob, BaResearchPitch, BaVideoPrompt, BaResearchStatus, BaDashboardMetrics, TelecallerBaLink, TelecallerDemoList, TelecallerDemoMetrics, TelecallerDemoRow, BaContactDetail, BaContactList, BaDemo, BaHome, BaQuotation, BaQuotationRow, BaScope, BaScopeRow, ClientDocumentUrl, ServicePrice, TelecallerHandoverDetailsResult, TelecallerLead, TelecallerLeadList, BaResearchGoogle, BaResearchPdf, TelecallerAppointoMetrics,
} from '../../shared/contracts.js';
import { quotationContentSchema, scopeContentSchema, type ScopeSection } from '../../shared/baContent.js';
import {
  baAiExtraSchema, baAssignedLeadsQuerySchema, baContactTouchSchema, baDemoSummarySchema, baDemoWorkflowStatusSchema, telecallerBaLinkSchema, telecallerDemoRequiredSchema, telecallerDemosQuerySchema, baContactUpdateSchema, baDigitalProfileSchema, baContactsQuerySchema, baConvertSchema, baDemoCreateSchema, baDemoStatusSchema, baDemoUpdateSchema, baDemosQuerySchema, baContactLogSchema, baResearchPitchSchema, baVideoPromptSchema, baResearchPdfSchema,
  baDocumentFileQuerySchema, baNoteSchema, baQuotationCreateSchema, baQuotationSchema, baReassignSchema, baScopeAiSchema, baScopeCreateSchema, baScopeSchema, servicePriceSchema,
  telecallerHandoverDetailsSchema, telecallerLeadSchema, telecallerLeadUpdateSchema, telecallerLeadsQuerySchema, uuidSchema
} from '../../shared/validation.js';
import { AppError, fromDatabaseError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { baAiSettings, callAiJson, checkAnswer, QUOTATION_SYSTEM, SCOPE_SYSTEM } from '../ba/ai.js';
// The PC research worker (research-worker/, started by ../ba/researchDispatch.ts) is kept for later; new research runs in n8n.
import { n8nResearchConfig, sendToN8n, type N8nResearchConfig, type ResearchStart } from '../ba/n8nResearch.js';
import { getServiceClient } from '../db/supabase.js';
import { placeDetails, placeIdOf } from '../ba/googlePlaces.js';
import { chooseWebsite, mergeSocial, runWebsiteCheck, socialFromSources } from '../ba/digitalProfile.js';
import type { safeGet } from '../net/safeFetch.js';
// pdf-lib is loaded only when a quotation / scope PDF is drawn, not on every start of the API.
const baPdf = () => import('../ba/pdf.js');
import type { BusinessAssociateRepository } from '../repositories/BusinessAssociateRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

/** Research runs only in n8n: with no n8n settings it refuses before a job is queued (fail closed), instead of waiting for a PC worker. */
function researchInN8n(): N8nResearchConfig {
  const cfg = n8nResearchConfig();
  if (!cfg) throw new AppError('SERVICE_UNAVAILABLE', 'Business research is not connected on this site yet. Ask the owner to set up the n8n research settings.');
  return cfg;
}

const BUCKET = 'ba-documents';
const FILE_URL_TTL_SECONDS = 120;
const serviceCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Unknown service.');
const followUpAt = (date: string | null | undefined) => (date === undefined ? undefined : date ? `${date}T09:00:00+05:30` : null);

/**
 * Business Associate: contacts handed over by Telecallers, quotations, demos and Scope of Project documents.
 * The database decides who may see or change anything; this layer validates input, asks the AI to write TEXT only (the database works out every
 * amount), draws the PDFs from the stored snapshot and stores them privately.
 */
export class BusinessAssociateService {
  constructor(
    private readonly repo: BusinessAssociateRepository,
    private readonly storage: StorageRepository,
    private readonly digital_: { get?: typeof safeGet } = {}
  ) {}

  home(): Promise<BaHome> { return this.repo.home(); }

  // ---- Telecaller <-> Business Associate synchronisation: both dashboards read the same lead / contact / demo rows (20270327000100)
  assignedLeads(query: unknown): Promise<BaAssignedLeadList> { return this.repo.assignedLeads(parse(baAssignedLeadsQuerySchema, query ?? {})); }
  metrics(): Promise<BaDashboardMetrics> { return this.repo.metrics(); }
  setDemoWorkflowStatus(contactId: unknown, body: unknown): Promise<TelecallerDemoRow> {
    const b = parse(baDemoWorkflowStatusSchema, body);
    return this.repo.setDemoWorkflowStatus(parse(uuidSchema, contactId), b.status, b.note ?? null);
  }
  addDemoSummary(demoId: unknown, body: unknown): Promise<BaDemo> { return this.repo.addDemoSummary(parse(uuidSchema, demoId), parse(baDemoSummarySchema, body).summary); }
  touchContact(contactId: unknown, body: unknown) { const b = parse(baContactTouchSchema, body); return this.repo.touchContact(parse(uuidSchema, contactId), b.channel, b.note ?? null); }
  telecallerDemos(query: unknown): Promise<TelecallerDemoList> { return this.repo.telecallerDemos(parse(telecallerDemosQuerySchema, query ?? {})); }
  telecallerDemoMetrics(): Promise<TelecallerDemoMetrics> { return this.repo.telecallerDemoMetrics(); }
  telecallerAppointoMetrics(): Promise<TelecallerAppointoMetrics | null> { return this.repo.telecallerAppointoMetrics(); }
  demoRequired(leadId: unknown, body: unknown): Promise<TelecallerDemoRow> {
    const b = parse(telecallerDemoRequiredSchema, body ?? {});
    return this.repo.demoRequired(parse(uuidSchema, leadId), b.required, b.note ?? null);
  }
  baLinks(): Promise<TelecallerBaLink[]> { return this.repo.baLinks(); }
  setBaLink(telecallerId: unknown, body: unknown) { return this.repo.setBaLink(parse(uuidSchema, telecallerId), parse(telecallerBaLinkSchema, body).baId); }
  assignees(): Promise<BaAssignee[]> { return this.repo.assignees(); }
  // the open hand-overs Sales Executives still hold (20270411000200); the database decides whose the caller may see
  heldBySalesExecutives(): Promise<BaHeldHandover[]> { return this.repo.heldBySalesExecutives(); }
  convertLead(leadId: unknown, body: unknown) {
    const i = parse(baConvertSchema, body ?? {});
    return this.repo.convertLead(parse(uuidSchema, leadId), i.assigneeId ?? null, i.note ?? null);
  }
  handoverDetails(leadId: unknown, body: unknown): Promise<TelecallerHandoverDetailsResult> {
    const i = parse(telecallerHandoverDetailsSchema, body ?? {});
    return this.repo.handoverDetails(parse(uuidSchema, leadId), i.website ?? null, i.instagram ?? null, i.requirements ?? null);
  }
  reassign(contactId: unknown, body: unknown) {
    const i = parse(baReassignSchema, body);
    return this.repo.reassign(parse(uuidSchema, contactId), i.assigneeId, i.reason ?? null);
  }

  // ---- contacts (Tasks)
  contacts(query: unknown): Promise<BaContactList> { return this.repo.contacts(parse(baContactsQuerySchema, query)); }
  contact(id: unknown): Promise<BaContactDetail> { return this.repo.contact(parse(uuidSchema, id)); }
  updateContact(id: unknown, body: unknown): Promise<BaContactDetail> {
    const { requirements, profile, nextFollowUp, stage } = parse(baContactUpdateSchema, body);
    const fields: Record<string, unknown> = {};
    if (requirements !== undefined) fields.requirements = requirements;
    if (profile !== undefined) fields.profile = profile;
    if (nextFollowUp !== undefined) fields.nextFollowUp = nextFollowUp;
    if (stage !== undefined) fields.stage = stage;
    return this.repo.updateContact(parse(uuidSchema, id), fields);
  }
  addNote(id: unknown, body: unknown) { return this.repo.addNote(parse(uuidSchema, id), parse(baNoteSchema, body).note); }
  logContact(id: unknown, body: unknown): Promise<BaContactDetail> {
    const i = parse(baContactLogSchema, body);
    return this.repo.logContact(parse(uuidSchema, id), i.channel, i.note ?? null);
  }

  // ---- price list
  prices(): Promise<ServicePrice[]> { return this.repo.prices(); }
  savePrice(code: unknown, body: unknown) {
    const c = parse(serviceCodeSchema, code);
    return this.repo.savePrice(c, parse(servicePriceSchema, body));
  }

  // ---- quotations
  quotations(query: unknown): Promise<BaQuotationRow[]> {
    const q = (query ?? {}) as Record<string, unknown>;
    return this.repo.quotations(q.contactId ? parse(uuidSchema, q.contactId) : undefined);
  }
  quotation(id: unknown): Promise<BaQuotation> { return this.repo.quotation(parse(uuidSchema, id)); }
  createQuotation(body: unknown): Promise<BaQuotation> {
    const { contactId, ...rest } = parse(baQuotationCreateSchema, body);
    return this.repo.saveQuotation(null, contactId, rest);
  }
  updateQuotation(id: unknown, body: unknown): Promise<BaQuotation> { return this.repo.saveQuotation(parse(uuidSchema, id), null, parse(baQuotationSchema, body)); }
  reviewQuotation(id: unknown) { return this.repo.reviewQuotation(parse(uuidSchema, id)); }
  reviseQuotation(id: unknown) { return this.repo.reviseQuotation(parse(uuidSchema, id)); }

  /** The AI drafts the words of the quotation. The lines, prices, tax and totals are fixed (worked out by the database) and are not the AI's to change. */
  async aiQuotation(id: unknown, body: unknown): Promise<BaQuotation> {
    const quotationId = parse(uuidSchema, id);
    const { instructions } = parse(baAiExtraSchema, body ?? {});
    const q = await this.repo.quotation(quotationId);
    if (q.status === 'FINAL') throw new AppError('CONFLICT', 'A finalised quotation cannot be changed. Create a new revision instead.');
    const payload = {
      client: { company: q.client.company, name: q.client.name, city: q.client.city, businessCategory: q.client.businessCategory },
      requirements: q.requirements,
      businessProfile: q.businessProfile,
      lines: q.items.map(i => ({ code: i.serviceCode, service: i.name, unit: i.unitLabel, quantity: i.quantity, unitPrice: i.unitPrice, discountPct: i.discountPct, lineTotal: i.total, note: i.description })),
      totals: { subtotal: q.subtotal, discountTotal: q.discountTotal, tax: q.taxTotal, total: q.total, gstApplicable: q.gstApplicable },
      paymentTerms: q.paymentTerms, validityDays: q.validityDays, timeline: q.timeline, notes: q.notes,
      extraInstructions: instructions ?? null
    };
    const ai = await callAiJson(baAiSettings(), QUOTATION_SYSTEM, payload, 4000);
    const content = checkAnswer(quotationContentSchema, ai.data);
    const codes = new Set(q.items.map(i => i.serviceCode));
    content.serviceDescriptions = Object.fromEntries(Object.entries(content.serviceDescriptions).filter(([k]) => codes.has(k)));
    return this.repo.saveQuotation(quotationId, null, { content, aiGenerated: true, aiModel: ai.model });
  }

  /** "Generate PDF": the database checks the quotation may be finalised, the PDF is drawn from its stored snapshot and stored privately, then it becomes final. */
  async finalizeQuotation(id: unknown): Promise<BaQuotation> {
    const quotationId = parse(uuidSchema, id);
    const snap = await this.repo.finalizeQuotationBegin(quotationId);
    const bytes = await (await baPdf()).renderQuotationPdf(snap);
    const path = `${snap.departmentId}/${snap.contactId}/quotation-${snap.number}-r${snap.revision}.pdf`;
    const file = await this.storage.storeGenerated(BUCKET, path, bytes, 'application/pdf');
    return this.repo.finalizeQuotationRecord(quotationId, { bucket: BUCKET, path, provider: file.provider, reference: file.reference, etag: file.etag, size: file.size });
  }

  async quotationFileUrl(id: unknown, query: unknown): Promise<ClientDocumentUrl> {
    const q = parse(baDocumentFileQuerySchema, query ?? {});
    const f = await this.repo.quotationFile(parse(uuidSchema, id));
    const url = await this.storage.signedDownloadUrl(f.bucket, f.path, FILE_URL_TTL_SECONDS, q.action === 'download' ? f.fileName : undefined, f.provider as 'R2' | 'SUPABASE' | null);
    return { url, expiresInSeconds: FILE_URL_TTL_SECONDS, fileName: f.fileName };
  }

  // ---- demos
  demos(query: unknown): Promise<BaDemo[]> { return this.repo.demos(parse(baDemosQuerySchema, query ?? {})); }
  createDemo(body: unknown): Promise<BaDemo> {
    const { contactId, ...rest } = parse(baDemoCreateSchema, body);
    return this.repo.saveDemo(null, contactId, rest);
  }
  updateDemo(id: unknown, body: unknown): Promise<BaDemo> { return this.repo.saveDemo(parse(uuidSchema, id), null, parse(baDemoUpdateSchema, body)); }
  demoStatus(id: unknown, body: unknown): Promise<BaDemo> {
    const i = parse(baDemoStatusSchema, body);
    return this.repo.demoStatus(parse(uuidSchema, id), i.status, i.feedback, i.followUpNotes);
  }

  // ---- scope of project
  scopes(contactId: unknown): Promise<BaScopeRow[]> { return this.repo.scopes(parse(uuidSchema, contactId)); }
  scope(id: unknown): Promise<BaScope> { return this.repo.scope(parse(uuidSchema, id)); }
  async createScope(body: unknown): Promise<BaScope> {
    const { contactId, ...rest } = parse(baScopeCreateSchema, body);
    const doc = await this.repo.saveScope(null, contactId, rest);
    if (rest.inputs) await this.repo.updateContact(contactId, { profile: rest.inputs });
    return doc;
  }
  async updateScope(id: unknown, body: unknown): Promise<BaScope> {
    const scopeId = parse(uuidSchema, id);
    const data = parse(baScopeSchema, body);
    const doc = await this.repo.saveScope(scopeId, null, data);
    if (data.inputs) await this.repo.updateContact(doc.contactId, { profile: data.inputs }); // quotations and scopes read the same facts
    return doc;
  }
  reviewScope(id: unknown) { return this.repo.reviewScope(parse(uuidSchema, id)); }

  /**
   * The AI writes the business analysis, the recommendations and the project scope from this client's own data and the approved service
   * catalogue. With "section" it rewrites that part only. Recommendations for services outside the catalogue are dropped.
   */
  async aiScope(id: unknown, body: unknown): Promise<BaScope> {
    const scopeId = parse(uuidSchema, id);
    const { instructions, section } = parse(baScopeAiSchema, body ?? {});
    const doc = await this.repo.scope(scopeId);
    if (doc.status === 'FINAL') throw new AppError('CONFLICT', 'A finalised version cannot be changed. Start a new version instead.');
    const ctx = await this.repo.scopeContext(doc.contactId);
    const payload = {
      client: ctx.client, requirements: ctx.requirements, profile: ctx.profile, inputs: doc.inputs, services: ctx.services, catalogue: ctx.catalogue,
      communicationNotes: ctx.communicationNotes, quotation: ctx.quotation, demos: ctx.demos,
      section: section ?? null,
      currentDocument: section ? doc.content : null,
      extraInstructions: instructions ?? null
    };
    const ai = await callAiJson(baAiSettings(), SCOPE_SYSTEM, payload, 8000);
    const catalogue = new Set(ctx.catalogue.map(c => c.code));
    let content: Partial<typeof scopeContentSchema._type>;
    if (section) {
      const picked = scopeContentSchema.pick({ [section]: true } as Record<ScopeSection, true>).extend({ missingInformation: scopeContentSchema.shape.missingInformation });
      content = { ...(doc.content as object), ...checkAnswer(picked, ai.data) };
    } else {
      content = checkAnswer(scopeContentSchema, ai.data);
    }
    if (content.recommendedSolutions) content.recommendedSolutions = content.recommendedSolutions.filter(r => catalogue.has(r.serviceCode));
    if (section) content.missingInformation = [...new Set([...(((doc.content as { missingInformation?: string[] }).missingInformation) ?? []), ...(content.missingInformation ?? [])])].slice(0, 20);
    return this.repo.saveScope(scopeId, null, { content, aiGenerated: true, aiModel: ai.model });
  }

  // ---- client research (web): suggestions for the profile fields
  /** The last research of this client, with no web call. */
  research(contactId: unknown): Promise<BaClientResearch | null> { return this.repo.researchLatest(parse(uuidSchema, contactId)); }

  // ---- Digital Profile: the client's website and social presence (no AI, no paid service)
  /** The last Digital Profile of this client, with no web call. */
  digitalProfile(contactId: unknown): Promise<BaDigitalProfile | null> { return this.repo.digitalProfileLatest(parse(uuidSchema, contactId)); }
  // Research runs in a separate worker: these only queue, cancel and read. The database decides who may (own client only to queue and cancel).
  researchStatus(contactId: unknown): Promise<BaResearchStatus> { return this.repo.researchStatus(parse(uuidSchema, contactId)); }
  async requestResearch(contactId: unknown): Promise<BaResearchJob> { const id = parse(uuidSchema, contactId), cfg = researchInN8n(); return this.runInN8n(id, cfg, await this.repo.researchRequest(id)); }
  async retryResearch(contactId: unknown): Promise<BaResearchJob> { const id = parse(uuidSchema, contactId), cfg = researchInN8n(); return this.runInN8n(id, cfg, await this.repo.researchRetry(id)); }
  /**
   * Starts the job just queued by the database (as the signed-in BA, who may start it) in n8n. Only that job is started (ba_research_start, service key):
   * a cancelled or already started job is never sent twice. If n8n does not accept it, the job ends as failed with the reason, so nothing hangs.
   */
  private async runInN8n(contactId: string, cfg: N8nResearchConfig, job: BaResearchJob): Promise<BaResearchJob> {
    const db = getServiceClient();
    const started = await db.rpc('ba_research_start', { p_job: job.id, p_worker: 'n8n' });
    if (started.error) {
      // the start function is missing until the migration runs, or refuses a client that already has its paid research: do not leave a job waiting
      await this.repo.researchCancel(contactId).catch(() => undefined);
      throw fromDatabaseError(started.error);
    }
    if (!started.data) return job;
    const failure = await sendToN8n(cfg, started.data as ResearchStart);
    if (failure) {
      const { error } = await db.rpc('ba_research_finish', { p_job: job.id, p_status: 'FAILED', p_report: null, p_error: failure });
      if (error) throw fromDatabaseError(error);
      throw new AppError('SERVICE_UNAVAILABLE', failure);
    }
    return { ...job, status: 'IN_PROGRESS', stage: 'Researching in n8n' };
  }
  cancelResearch(contactId: unknown): Promise<BaResearchJob> { return this.repo.researchCancel(parse(uuidSchema, contactId)); }
  researchPitch(contactId: unknown): Promise<BaResearchPitch | null> { return this.repo.researchPitch(parse(uuidSchema, contactId)); }
  saveResearchPitch(contactId: unknown, body: unknown): Promise<BaResearchPitch> {
    const i = parse(baResearchPitchSchema, body);
    return this.repo.saveResearchPitch(parse(uuidSchema, contactId), i.reportId, i.body);
  }
  videoPrompts(contactId: unknown): Promise<BaVideoPrompt[]> { return this.repo.videoPrompts(parse(uuidSchema, contactId)); }
  saveVideoPrompt(contactId: unknown, body: unknown): Promise<BaVideoPrompt> {
    const i = parse(baVideoPromptSchema, body);
    return this.repo.saveVideoPrompt(parse(uuidSchema, contactId), i.reportId, i.language, i.settings, i.body, i.requestKey);
  }
  deleteVideoPrompt(id: unknown): Promise<null> { return this.repo.deleteVideoPrompt(parse(uuidSchema, id)); }
  /**
   * Google Maps details of the places the client's latest research names (its own listing and Google-found competitors), read live from
   * Google each time because only place IDs may be stored. The research status read is the access check (another user's client is refused).
   */
  async researchGoogle(contactId: unknown): Promise<BaResearchGoogle> {
    const status = await this.repo.researchStatus(parse(uuidSchema, contactId));
    const configured = !!process.env.GOOGLE_PLACES_API_KEY?.trim();
    const r = status.report?.report;
    if (!configured || !r) return { configured, places: {} };
    const comp = r.competitors;
    const others = [...(comp?.items ?? []), ...(comp?.rejected ?? []), ...(comp?.reference ?? [])].map(x => placeIdOf(x.sourceUrl)).filter((x): x is string => !!x);
    return { configured, places: await placeDetails(r.business?.googlePlaceId ?? r.reviews?.placeId ?? null, others) };
  }
  /** The edited research as a PDF, made now and not stored. Reading the research status first lets the database refuse a client that is not this user's. */
  async researchPdf(contactId: unknown, body: unknown): Promise<BaResearchPdf> {
    const id = parse(uuidSchema, contactId);
    const i = parse(baResearchPdfSchema, body);
    await this.repo.researchStatus(id);
    const issuedAt = new Date().toISOString();
    const bytes = await (await baPdf()).renderResearchPdf({ title: i.title, subtitle: i.subtitle ?? null, sections: i.sections, issuedAt });
    const name = i.title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'business-research';
    return { fileName: `${name}-${issuedAt.slice(0, 10)}.pdf`, base64: Buffer.from(bytes).toString('base64') };
  }

  /**
   * Checks the client's website (typed, else the Scope profile's, else a verified research suggestion) and collects the social links found on it
   * and in the last research. With no website known, a run without checks is stored ("No verified website found"), with the research's social links.
   */
  async runDigitalProfile(contactId: unknown, body: unknown): Promise<BaDigitalProfile> {
    const id = parse(uuidSchema, contactId);
    const { website } = parse(baDigitalProfileSchema, body ?? {});
    const begin = await this.repo.digitalProfileBegin(id);
    const chosen = chooseWebsite(website, begin);
    const fromResearch = socialFromSources(begin.researchSources ?? []);
    if (!chosen) {
      const analysis = { websiteUrl: null, fetchedUrl: null, httpStatus: null, jsRendered: false, checks: [] };
      return this.repo.digitalProfileRecord(id, { website: null, source: null, analysis, social: fromResearch });
    }
    const out = await runWebsiteCheck(chosen.url, { get: this.digital_.get });
    return this.repo.digitalProfileRecord(id, { website: chosen.url, source: chosen.source, analysis: out.analysis, social: mergeSocial(out.social, fromResearch) });
  }

  async finalizeScope(id: unknown): Promise<BaScope> {
    const scopeId = parse(uuidSchema, id);
    const snap = await this.repo.finalizeScopeBegin(scopeId);
    const bytes = await (await baPdf()).renderScopePdf(snap);
    const path = `${snap.departmentId}/${snap.contactId}/scope-v${snap.version}.pdf`;
    const file = await this.storage.storeGenerated(BUCKET, path, bytes, 'application/pdf');
    return this.repo.finalizeScopeRecord(scopeId, { bucket: BUCKET, path, provider: file.provider, reference: file.reference, etag: file.etag, size: file.size });
  }

  async scopeFileUrl(id: unknown, query: unknown): Promise<ClientDocumentUrl> {
    const q = parse(baDocumentFileQuerySchema, query ?? {});
    const f = await this.repo.scopeFile(parse(uuidSchema, id));
    const url = await this.storage.signedDownloadUrl(f.bucket, f.path, FILE_URL_TTL_SECONDS, q.action === 'download' ? f.fileName : undefined, f.provider as 'R2' | 'SUPABASE' | null);
    return { url, expiresInSeconds: FILE_URL_TTL_SECONDS, fileName: f.fileName };
  }

  // ---- the Business Associate's own leads
  leads(query: unknown): Promise<TelecallerLeadList> { return this.repo.leads(parse(telecallerLeadsQuerySchema, query)); }
  lead(id: unknown): Promise<TelecallerLead> { return this.repo.lead(parse(uuidSchema, id)); }
  createLead(body: unknown): Promise<TelecallerLead> {
    const { services, leadTemperature, callStatus, followUpDate, ...fields } = parse(telecallerLeadSchema, body);
    return this.repo.saveLead(null, { ...fields, nextFollowUpAt: followUpAt(followUpDate) ?? null }, services, leadTemperature, callStatus);
  }
  updateLead(id: unknown, body: unknown): Promise<TelecallerLead> {
    const { services, leadTemperature, callStatus, followUpDate, ...fields } = parse(telecallerLeadUpdateSchema, body);
    const at = followUpAt(followUpDate);
    return this.repo.saveLead(parse(uuidSchema, id), { ...fields, ...(at !== undefined ? { nextFollowUpAt: at } : {}) }, services ?? null, leadTemperature, callStatus);
  }
}
