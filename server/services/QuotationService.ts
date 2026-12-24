import type { BaResearchJob, ClientDocumentUrl, ClientResearch, QuotationClientDetails, QuotationDetail, QuotationList, QuotationSendResult, QuotationWorkflow } from '../../shared/contracts.js';
import { quotationContentSchema } from '../../shared/baContent.js';
import {
  baAiExtraSchema, baDocumentFileQuerySchema, baQuotationSchema, clientResearchInsightsSchema, quotationCreateSchema, quotationDecideSchema, quotationListQuerySchema, quotationOutcomeSchema,
  quotationSendSchema, uuidSchema
} from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { baAiSettings, callAiJson, checkAnswer, QUOTATION_SYSTEM } from '../ba/ai.js';
import { researchInN8n, runResearchInN8n } from '../ba/startResearch.js';
import { sendQuotationEmail, type QuotationMailOutcome, type QuotationMailInput } from '../quotations/mailer.js';
import type { QuotationRepository } from '../repositories/QuotationRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';
import type { StorageProviderName } from '../storage/types.js';

// pdf-lib is loaded only when a PDF is drawn.
const baPdf = () => import('../ba/pdf.js');
const BUCKET = 'ba-documents';
const FILE_URL_TTL_SECONDS = 120;
const rupees = (n: number) => `Rs.${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateText = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null);

type Mailer = (i: QuotationMailInput) => Promise<QuotationMailOutcome>;

/**
 * The company's standard quotation, for every sales role (Team Member, Team Lead, Department Head, Business Associate, CEO, MD): the Business
 * Associate's format, linked to a lead or customer. The database works out every amount, decides who may see, change, approve and send each
 * quotation and enforces the CEO's approval of a discount; this layer validates input, has the AI write the words only, draws and stores the
 * PDF and e-mails it.
 */
export class QuotationService {
  constructor(
    private readonly repo: QuotationRepository,
    private readonly storage: StorageRepository,
    private readonly mailer: Mailer = i => sendQuotationEmail(i)
  ) {}

  // ---- the client a quotation is for: details and the one saved research. Only requestResearch starts the paid run; the database refuses a second one
  workflow(): Promise<QuotationWorkflow> { return this.repo.workflow(); }
  client(customerId: unknown): Promise<QuotationClientDetails> { return this.repo.client(parse(uuidSchema, customerId)); }
  research(customerId: unknown): Promise<ClientResearch> { return this.repo.research(parse(uuidSchema, customerId)); }
  async requestResearch(customerId: unknown): Promise<BaResearchJob> {
    const id = parse(uuidSchema, customerId), cfg = researchInN8n();
    return runResearchInN8n(cfg, await this.repo.researchRequest(id), () => this.repo.researchCancel(id));
  }
  cancelResearch(customerId: unknown): Promise<BaResearchJob> { return this.repo.researchCancel(parse(uuidSchema, customerId)); }
  saveInsights(customerId: unknown, body: unknown): Promise<ClientResearch> {
    const { reportId, insights } = parse(clientResearchInsightsSchema, body);
    return this.repo.saveInsights(parse(uuidSchema, customerId), reportId, insights);
  }

  async list(query: unknown): Promise<QuotationList> {
    const { page, pageSize, ...f } = parse(quotationListQuerySchema, query ?? {});
    const filter = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    return this.repo.list(filter, (page - 1) * pageSize, pageSize);
  }
  get(id: unknown): Promise<QuotationDetail> { return this.repo.get(parse(uuidSchema, id)); }
  create(body: unknown): Promise<QuotationDetail> {
    const { customerId, ...rest } = parse(quotationCreateSchema, body);
    return this.repo.save(null, customerId, rest);
  }
  update(id: unknown, body: unknown): Promise<QuotationDetail> { return this.repo.save(parse(uuidSchema, id), null, parse(baQuotationSchema, body)); }
  review(id: unknown) { return this.repo.review(parse(uuidSchema, id)); }
  revise(id: unknown) { return this.repo.revise(parse(uuidSchema, id)); }
  requestApproval(id: unknown) { return this.repo.requestApproval(parse(uuidSchema, id)); }
  decide(id: unknown, body: unknown) {
    const d = parse(quotationDecideSchema, body);
    return this.repo.decide(parse(uuidSchema, id), d.approve, d.note ?? null);
  }
  outcome(id: unknown, body: unknown) {
    const d = parse(quotationOutcomeSchema, body);
    return this.repo.setOutcome(parse(uuidSchema, id), d.outcome, d.note ?? null);
  }

  /** The AI writes the words; the lines, prices, tax and totals are the database's and are not the AI's to change. */
  async ai(id: unknown, body: unknown): Promise<QuotationDetail> {
    const quotationId = parse(uuidSchema, id);
    const { instructions } = parse(baAiExtraSchema, body ?? {});
    const q = await this.repo.get(quotationId);
    if (q.status !== 'DRAFT') throw new AppError('CONFLICT', 'A finalised quotation cannot be changed. Create a new revision instead.');
    const payload = {
      client: { company: q.client?.company ?? null, name: q.client?.name ?? null, city: q.client?.city ?? null, businessCategory: q.client?.businessCategory ?? null },
      requirements: q.requirements,
      businessProfile: q.businessProfile ?? {},
      lines: q.items.map(i => ({ code: i.serviceCode, service: i.name, unit: i.unitLabel, quantity: i.quantity, unitPrice: i.unitPrice, discountPct: i.discountPct, lineTotal: i.total, note: i.description })),
      totals: { subtotal: q.subtotal, discountTotal: q.discountTotal, tax: q.taxTotal, total: q.total, gstApplicable: q.gstApplicable },
      paymentTerms: q.paymentTerms, validityDays: q.validityDays, timeline: q.timeline, notes: q.notes,
      extraInstructions: instructions ?? null
    };
    const ai = await callAiJson(baAiSettings(), QUOTATION_SYSTEM, payload, 4000);
    const content = checkAnswer(quotationContentSchema, ai.data);
    const codes = new Set(q.items.map(i => i.serviceCode));
    content.serviceDescriptions = Object.fromEntries(Object.entries(content.serviceDescriptions).filter(([k]) => codes.has(k)));
    return this.repo.save(quotationId, null, { content, aiGenerated: true, aiModel: ai.model });
  }

  /** "Generate PDF": the database checks it may be finalised (a discount needs the CEO's approval), the PDF is drawn and stored privately, then it is final. */
  async finalize(id: unknown): Promise<QuotationDetail> {
    const quotationId = parse(uuidSchema, id);
    const snap = await this.repo.finalizeBegin(quotationId);
    const bytes = await (await baPdf()).renderQuotationPdf({ ...snap, client: snap.client ?? { name: '', company: null, phone: null, email: null, address: null, city: null, businessCategory: null } } as never);
    const file = await this.storage.storeGenerated(BUCKET, snap.pdfPath, bytes, 'application/pdf');
    return this.repo.finalizeRecord(quotationId, { bucket: BUCKET, path: snap.pdfPath, provider: file.provider, reference: file.reference, etag: file.etag, size: file.size });
  }

  async fileUrl(id: unknown, query: unknown): Promise<ClientDocumentUrl> {
    const q = parse(baDocumentFileQuerySchema, query ?? {});
    const f = await this.repo.file(parse(uuidSchema, id));
    const url = await this.storage.signedDownloadUrl(f.bucket, f.path, FILE_URL_TTL_SECONDS, q.action === 'download' ? f.fileName : undefined, f.provider as StorageProviderName | null);
    return { url, expiresInSeconds: FILE_URL_TTL_SECONDS, fileName: f.fileName };
  }

  /**
   * "Send to client": the database claims the sending (two clicks send one e-mail) and gives the client's address; the stored PDF is e-mailed;
   * only an e-mail the mail server accepted marks the quotation as sent. Anything else releases the claim so it can be tried again at once.
   */
  async send(id: unknown, body: unknown): Promise<QuotationSendResult> {
    const quotationId = parse(uuidSchema, id);
    const { channels = ['EMAIL'] } = parse(quotationSendSchema, body ?? {});
    const begin = await this.repo.sendBegin(quotationId);
    let email: QuotationMailOutcome;
    try {
      const q = begin.quotation;
      const f = await this.repo.file(quotationId);
      const pdf = await this.storage.readStored(f.provider as StorageProviderName | null, f.bucket, f.path);
      email = await this.mailer({
        to: begin.to, contactName: begin.contactName, number: q.number, revision: q.revision, total: rupees(q.total), validUntil: dateText(q.validUntil),
        senderName: q.owner?.name ?? null, pdf, customerId: q.customerId
      });
    } catch (e) {
      await this.repo.sendRelease(quotationId).catch(() => undefined);
      throw e;
    }
    if (email.outcome !== 'SENT') {
      await this.repo.sendRelease(quotationId).catch(() => undefined);
      return { quotation: await this.repo.get(quotationId), delivery: { email: { outcome: email.outcome, detail: email.detail, to: email.to } } };
    }
    const quotation = await this.repo.markSent(quotationId, channels, email.to ?? begin.to);
    return { quotation, delivery: { email: { outcome: email.outcome, detail: email.detail, to: email.to } } };
  }
}
