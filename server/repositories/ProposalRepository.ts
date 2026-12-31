import type { SupabaseClient } from '@supabase/supabase-js';
import type { CatalogImportResult, CatalogList, CatalogPackage, NegotiationDetail, NegotiationList, ProposalDetail, ProposalList, ProposalOfferSettings, BrandRecord, TrustedBrand, ProposalRecommendation, ProposalSummary } from '../../shared/contracts.js';
import { shownBrands } from '../proposals/brands.js';
import { unwrap } from './base.js';

/** The package catalogue and the web proposals. Who may read, change, publish or send is decided inside the database functions (20270520000100). */
export class ProposalRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    return unwrap(await this.db.rpc(name, args)) as T;
  }

  catalog() { return this.rpc<CatalogList>('catalog_packages_list'); }
  importCatalog(rows: unknown[]) { return this.rpc<CatalogImportResult>('catalog_import', { p_rows: rows }); }
  setPrice(packageId: string, price: number | null, gstRate: number, maxDiscountPct: number | null, isActive: boolean) {
    return this.rpc<CatalogPackage>('catalog_package_set_price', { p_package: packageId, p_price: price, p_gst: gstRate, p_max_discount: maxDiscountPct, p_active: isActive });
  }

  brands() { return this.rpc<{ items: BrandRecord[] }>('quotation_brands_list'); }
  saveBrand(id: string | null, brand: unknown) { return this.rpc<BrandRecord>('quotation_brand_save', { p_id: id, p_brand: brand }); }
  deleteBrand(id: string) { return this.rpc<{ removed: true }>('quotation_brand_delete', { p_id: id }); }
  shownBrands(trade: string, business: string | null | undefined): Promise<TrustedBrand[] | undefined> { return shownBrands(this.db, trade, business); }

  list(mine: boolean, offset: number, limit: number) { return this.rpc<ProposalList>('proposal_list', { p_filter: { mine }, p_offset: offset, p_limit: limit }); }
  get(id: string) { return this.rpc<ProposalDetail>('proposal_get', { p_id: id }); }
  forQuotation(quotationId: string) { return this.rpc<ProposalDetail | null>('proposal_for_quotation', { p_quotation: quotationId }); }
  prepare(quotationId: string, insights: unknown, theme: unknown, themeSource: string | null) {
    return this.rpc<ProposalSummary>('proposal_prepare', { p_quotation: quotationId, p_insights: insights ?? null, p_theme: theme ?? null, p_theme_source: themeSource });
  }
  recommendations(id: string) { return this.rpc<ProposalRecommendation[]>('proposal_recommendations', { p_id: id }); }
  clientLogo(id: string, logo: string | null, set: boolean) { return this.rpc<{ logo: string | null }>('proposal_client_logo', { p_id: id, p_logo: logo, p_set: set }); }
  offer(id: string) { return this.rpc<ProposalOfferSettings>('proposal_offer', { p_id: id }); }
  setOffer(id: string, pct: number | null, until: string | null) { return this.rpc<ProposalOfferSettings>('proposal_set_offer', { p_id: id, p_pct: pct, p_until: until }); }
  setRecommendations(id: string, items: unknown[]) { return this.rpc<ProposalRecommendation[]>('proposal_set_recommendations', { p_id: id, p_items: items }); }
  approveInsights(id: string) { return this.rpc<ProposalSummary>('proposal_approve_insights', { p_id: id }); }
  publish(id: string) { return this.rpc<ProposalSummary>('proposal_publish', { p_id: id }); }
  markShared(id: string) { return this.rpc<ProposalSummary>('proposal_mark_shared', { p_id: id }); }
  // negotiations (20270607000200)
  negotiations(mine: boolean, status: string | null, offset: number, limit: number) {
    return this.rpc<NegotiationList>('negotiation_list', { p_mine: mine, p_status: status, p_offset: offset, p_limit: limit });
  }
  negotiation(id: string) { return this.rpc<NegotiationDetail>('negotiation_get', { p_id: id }); }
  reviewNegotiation(id: string) { return this.rpc<NegotiationDetail>('negotiation_review', { p_id: id }); }
  respondNegotiation(id: string, action: string, amount: number | null, message: string | null, seen: number) {
    return this.rpc<NegotiationDetail>('negotiation_respond', { p_id: id, p_action: action, p_amount: amount, p_message: message, p_seen: seen });
  }
  requestWhatsApp(id: string, resend: boolean) {
    return this.rpc<{ id: string; status: string; detail: string | null; recipient: string | null; version: number; attempts: number }>('proposal_whatsapp_request', { p_id: id, p_resend: resend });
  }
}
