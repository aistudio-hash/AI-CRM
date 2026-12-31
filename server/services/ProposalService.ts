import type { CatalogImportResult, CatalogList, CatalogPackage, NegotiationDetail, NegotiationList, ProposalDetail, ProposalList, ProposalOfferSettings, ProposalRecommendation, ProposalSummary, ProposalTheme, PublicProposal, ProposalWhatsAppRequest } from '../../shared/contracts.js';
import { brandSaveSchema,
  catalogImportSchema, catalogPackageIdSchema, catalogPriceSchema, negotiationListQuerySchema, negotiationRespondSchema, proposalListQuerySchema, clientLogoSchema, proposalOfferSchema, proposalPrepareSchema, proposalRecommendationsSchema, proposalThemeRequestSchema, proposalWhatsAppSchema, uuidSchema
} from '../../shared/validation.js';
import { baAiSettings, callAiJson } from '../ba/ai.js';
import { parse } from '../http/validate.js';
import { industryTheme, PROPOSAL_PRESETS, presetFor, THEME_SYSTEM, validTheme } from '../proposals/theme.js';
import { proposalWhatsAppDelivery, runProposalWhatsApp } from '../proposals/whatsapp.js';
import type { ProposalRepository } from '../repositories/ProposalRepository.js';
import type { QuotationRepository } from '../repositories/QuotationRepository.js';

type Runner = (dispatchId: string) => Promise<unknown>;

/**
 * The inventory catalogue (import, authorised price confirmation) and the web proposal of a quotation: prepare (insights, theme), approve,
 * publish, share, send by WhatsApp, track. Prices and totals are the database's; this layer validates input and picks the theme.
 */
export class ProposalService {
  constructor(
    private readonly repo: ProposalRepository,
    private readonly quotations: QuotationRepository,
    private readonly sendNow: Runner = () => runProposalWhatsApp({ limit: 5 })
  ) {}

  catalog(): Promise<CatalogList> { return this.repo.catalog(); }
  importCatalog(body: unknown): Promise<CatalogImportResult> { return this.repo.importCatalog(parse(catalogImportSchema, body).rows); }
  setPrice(packageId: unknown, body: unknown): Promise<CatalogPackage> {
    const b = parse(catalogPriceSchema, body);
    return this.repo.setPrice(parse(catalogPackageIdSchema, packageId), b.price, b.gstRate, b.maxDiscountPct, b.isActive);
  }

  list(query: unknown): Promise<ProposalList> {
    const q = parse(proposalListQuerySchema, query ?? {});
    return this.repo.list(q.mine === 'true', (q.page - 1) * q.pageSize, q.pageSize);
  }
  /** The detail with its preview and snapshot in the theme the client's page shows (industryTheme), so the Business Associate sees the same page. */
  private async themed(d: ProposalDetail): Promise<ProposalDetail> {
    const page = async (v: PublicProposal | null) => {
      if (!v) return v;
      const theme = industryTheme(v.theme, v.business);
      return { ...v, theme, brands: await this.repo.shownBrands(theme.preset, v.business?.name) };
    };
    const [snapshot, preview] = await Promise.all([page(d.snapshot), page(d.preview)]);
    return { ...d, snapshot, preview };
  }

  // the trusted brands of the quotation page: who may read and change the list is decided in the database
  brands() { return this.repo.brands(); }
  addBrand(body: unknown) { return this.repo.saveBrand(null, parse(brandSaveSchema, body)); }
  changeBrand(id: unknown, body: unknown) { return this.repo.saveBrand(parse(uuidSchema, id), parse(brandSaveSchema, body)); }
  removeBrand(id: unknown) { return this.repo.deleteBrand(parse(uuidSchema, id)); }
  private async detail(id: string): Promise<ProposalDetail> { return this.themed(await this.repo.get(id)); }
  get(id: unknown): Promise<ProposalDetail> { return this.detail(parse(uuidSchema, id)); }
  async forQuotation(quotationId: unknown): Promise<ProposalDetail | null> { const d = await this.repo.forQuotation(parse(uuidSchema, quotationId)); return d && this.themed(d); }

  /** Saves the draft insights and/or theme. The first save picks the industry's predefined theme so a proposal always has one. */
  async prepare(quotationId: unknown, body: unknown): Promise<ProposalDetail> {
    const id = parse(uuidSchema, quotationId);
    const b = parse(proposalPrepareSchema, body ?? {});
    // unreadable colours are never stored: the predefined theme stays
    let theme: ProposalTheme | null = b.theme ? validTheme(b.theme) : null;
    let source: 'AI' | 'PRESET' = theme ? b.themeSource ?? 'PRESET' : 'PRESET';
    if (!theme && !(await this.repo.forQuotation(id))?.theme) {
      const q = await this.quotations.get(id);
      theme = presetFor(q.client?.businessCategory, q.client?.company ?? q.client?.name);
      source = 'PRESET';
    }
    const p = await this.repo.prepare(id, b.insights ?? null, theme, theme ? source : null);
    return this.detail(p.id);
  }

  /** "Generate theme": AI tokens when the AI is set up and its answer passes the checks, otherwise the industry's predefined theme. */
  async theme(quotationId: unknown, body: unknown): Promise<ProposalDetail> {
    const id = parse(uuidSchema, quotationId);
    const req = parse(proposalThemeRequestSchema, body ?? {});
    const q = await this.quotations.get(id);
    let theme: ProposalTheme = req.preset && PROPOSAL_PRESETS[req.preset] ? { ...PROPOSAL_PRESETS[req.preset] } : presetFor(q.client?.businessCategory, q.client?.company ?? q.client?.name);
    let source: 'AI' | 'PRESET' = 'PRESET';
    const ai = baAiSettings();
    if (req.mode === 'AI' && ai.apiKey) {
      try {
        const r = await callAiJson({ ...ai, timeoutMs: Math.min(ai.timeoutMs, 30_000) }, THEME_SYSTEM, { business: q.client?.company ?? q.client?.name ?? null, category: q.client?.businessCategory ?? null }, 400);
        const t = validTheme({ ...(r.data as object), preset: String((r.data as { preset?: unknown })?.preset ?? theme.preset).slice(0, 40) });
        if (t) { theme = t; source = 'AI'; }
      } catch { /* the predefined theme stays */ }
    }
    const p = await this.repo.prepare(id, null, theme, source);
    return this.detail(p.id);
  }

  /** The recommended services and the BA's selling prices; the database checks the owner and the price rule (20270602000100). */
  recommendations(id: unknown): Promise<ProposalRecommendation[]> { return this.repo.recommendations(parse(uuidSchema, id)); }
  setRecommendations(id: unknown, body: unknown): Promise<ProposalRecommendation[]> {
    return this.repo.setRecommendations(parse(uuidSchema, id), parse(proposalRecommendationsSchema, body).items);
  }
  /** The client's logo on their page; the database checks the owner. */
  clientLogo(id: unknown): Promise<{ logo: string | null }> { return this.repo.clientLogo(parse(uuidSchema, id), null, false); }
  setClientLogo(id: unknown, body: unknown): Promise<{ logo: string | null }> {
    return this.repo.clientLogo(parse(uuidSchema, id), parse(clientLogoSchema, body).logo, true);
  }
  /** The client's offer; the database checks the owner, the approved discount limits and the deadline (20270604000300). */
  offer(id: unknown): Promise<ProposalOfferSettings> { return this.repo.offer(parse(uuidSchema, id)); }
  setOffer(id: unknown, body: unknown): Promise<ProposalOfferSettings> {
    const b = parse(proposalOfferSchema, body);
    return this.repo.setOffer(parse(uuidSchema, id), b.pct || null, b.pct ? b.until ?? null : null);
  }
  async approveInsights(id: unknown): Promise<ProposalDetail> { const p = await this.repo.approveInsights(parse(uuidSchema, id)); return this.detail(p.id); }
  async publish(id: unknown): Promise<ProposalDetail> { const p = await this.repo.publish(parse(uuidSchema, id)); return this.detail(p.id); }
  async markShared(id: unknown): Promise<ProposalSummary> { return this.repo.markShared(parse(uuidSchema, id)); }

  /** Negotiations (20270607000200): the database checks the owner, the pricing limits, the expiry and that nothing newer was said. */
  negotiations(query: unknown): Promise<NegotiationList> {
    const q = parse(negotiationListQuerySchema, query ?? {});
    return this.repo.negotiations(q.mine === 'true', q.status ?? null, (q.page - 1) * q.pageSize, q.pageSize);
  }
  negotiation(id: unknown): Promise<NegotiationDetail> { return this.repo.negotiation(parse(uuidSchema, id)); }
  reviewNegotiation(id: unknown): Promise<NegotiationDetail> { return this.repo.reviewNegotiation(parse(uuidSchema, id)); }
  /** Saves the answer, then sends the client's WhatsApp at once (the scheduled run retries it); a WhatsApp problem never undoes the answer. */
  async respondNegotiation(id: unknown, body: unknown): Promise<NegotiationDetail> {
    const nid = parse(uuidSchema, id);
    const b = parse(negotiationRespondSchema, body);
    const n = await this.repo.respondNegotiation(nid, b.action, b.action === 'COUNTER' ? b.amount ?? null : null, b.message || null, b.seen);
    if (b.action === 'MESSAGE' || n.whatsapp?.status !== 'PENDING') return n;
    await this.sendNow(nid).catch(() => undefined);
    return this.repo.negotiation(nid).catch(() => n);
  }

  /** Queues the message (one per version and number) and tries it at once; the scheduled run retries a busy provider. */
  async whatsapp(id: unknown, body: unknown): Promise<ProposalWhatsAppRequest> {
    const { resend = false } = parse(proposalWhatsAppSchema, body ?? {});
    const pid = parse(uuidSchema, id);
    let w = await this.repo.requestWhatsApp(pid, resend);
    if (w.status === 'PENDING') {
      await this.sendNow(w.id).catch(() => undefined);
      // asked again without resend it only reads this message back (the proposal's newest one may be an answer to a negotiation)
      w = await this.repo.requestWhatsApp(pid, false).catch(() => w);
    } else if (resend && ['ACCEPTED', 'DELIVERED', 'READ'].includes(w.status)) {
      w = { ...w, detail: 'It was sent a moment ago, so it was not sent again. Wait a minute to send it once more.' };
    }
    return { ...w, delivery: proposalWhatsAppDelivery() };
  }
}
