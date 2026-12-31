import type { BrandRecord,
  CatalogImportResult, CatalogList, CatalogPackage, NegotiationDetail, NegotiationList, PublicNegotiation, PublicPaymentCheckout, PublicPaymentState, ProposalDetail, ProposalInsights, ProposalOfferSettings, ProposalRecommendation, ProposalList, ProposalSummary, ProposalTheme, ProposalWhatsAppRequest,
  PublicProposal, PublicProposalAnswer, PublicProposalExpired
} from '../../../shared/contracts';
import { api } from './client';
import type { BrandSaveInput } from '../../../shared/validation';

/** The package catalogue and web proposals (docs/QUOTATION_CART_AND_PROPOSALS.md). */
export const catalogApi = {
  list: () => api.get<CatalogList>('/catalog/packages'),
  import: (rows: unknown[]) => api.post<CatalogImportResult>('/catalog/packages/import', { rows }),
  setPrice: (packageId: string, b: { price: number | null; gstRate: number; maxDiscountPct: number | null; isActive: boolean }) =>
    api.patch<CatalogPackage>(`/catalog/packages/${encodeURIComponent(packageId)}`, b)
};

export const brandsApi = {
  list: () => api.get<{ items: BrandRecord[] }>('/quotation-brands'),
  save: (id: string | null, b: BrandSaveInput) => (id ? api.patch<BrandRecord>(`/quotation-brands/${id}`, b) : api.post<BrandRecord>('/quotation-brands', b)),
  remove: (id: string) => api.delete<{ removed: true }>(`/quotation-brands/${id}`)
};

export const clientLogoApi = {
  get: (id: string) => api.get<{ logo: string | null }>(`/proposals/${id}/client-logo`),
  save: (id: string, logo: string | null) => api.patch<{ logo: string | null }>(`/proposals/${id}/client-logo`, { logo })
};

export const proposalsApi = {
  list: (q: { mine?: boolean; page?: number; pageSize?: number } = {}) =>
    api.get<ProposalList>('/proposals', { mine: q.mine === false ? 'false' : 'true', page: q.page, pageSize: q.pageSize }),
  get: (id: string) => api.get<ProposalDetail>(`/proposals/${id}`),
  forQuotation: (quotationId: string) => api.get<ProposalDetail | null>(`/quotations/${quotationId}/proposal`),
  prepare: (quotationId: string, b: { insights?: ProposalInsights; theme?: ProposalTheme; themeSource?: 'AI' | 'PRESET' }) =>
    api.patch<ProposalDetail>(`/quotations/${quotationId}/proposal`, b),
  theme: (quotationId: string, mode: 'AI' | 'PRESET', preset?: string) => api.post<ProposalDetail>(`/quotations/${quotationId}/proposal/theme`, { mode, preset }),
  recommendations: (id: string) => api.get<ProposalRecommendation[]>(`/proposals/${id}/recommendations`),
  setRecommendations: (id: string, items: { ref: string; include: boolean; requestPrice: boolean; price: number | null }[]) =>
    api.patch<ProposalRecommendation[]>(`/proposals/${id}/recommendations`, { items }),
  offer: (id: string) => api.get<ProposalOfferSettings>(`/proposals/${id}/offer`),
  setOffer: (id: string, pct: number | null, until: string | null) => api.patch<ProposalOfferSettings>(`/proposals/${id}/offer`, { pct, until }),
  approveInsights: (id: string) => api.post<ProposalDetail>(`/proposals/${id}/approve-insights`),
  publish: (id: string) => api.post<ProposalDetail>(`/proposals/${id}/publish`),
  shared: (id: string) => api.post<ProposalSummary>(`/proposals/${id}/shared`),
  whatsapp: (id: string, resend = false) => api.post<ProposalWhatsAppRequest>(`/proposals/${id}/whatsapp`, { resend })
};

/** Negotiations between the client and the Business Associate (20270607000200). */
export const negotiationsApi = {
  list: (q: { mine?: boolean; page?: number; pageSize?: number } = {}) =>
    api.get<NegotiationList>('/negotiations', { mine: q.mine === false ? 'false' : 'true', page: q.page, pageSize: q.pageSize }),
  get: (id: string) => api.get<NegotiationDetail>(`/negotiations/${id}`),
  review: (id: string) => api.post<NegotiationDetail>(`/negotiations/${id}/review`),
  respond: (id: string, b: { action: 'ACCEPT' | 'COUNTER' | 'DECLINE' | 'MESSAGE'; amount?: number; message?: string; seen: number }) => api.post<NegotiationDetail>(`/negotiations/${id}/respond`, b)
};

/** The client's page: plain fetch, no session. */
async function publicCall<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let json: { success?: boolean; data?: T; error?: { message?: string } } = {};
  try { json = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !json.success) throw new Error(json.error?.message || (res.status === 429 ? 'Too many attempts. Please wait a few minutes.' : 'Something went wrong. Please try again.'));
  return json.data as T;
}

export const publicProposalApi = {
  view: (token: string, preview = false) => publicCall<PublicProposal | PublicProposalExpired>('GET', `/public/proposals/${encodeURIComponent(token)}${preview ? '?preview=1' : ''}`),
  respond: (token: string, b: { version: number; kind: 'ACCEPTED' | 'CHANGES_REQUESTED'; name?: string; note?: string; website?: string; addons?: number[]; expectedPrice?: number }) =>
    publicCall<PublicProposalAnswer>('POST', `/public/proposals/${encodeURIComponent(token)}/respond`, b),
  // online payment (20270628000300): the server decides the amount and asks Razorpay itself; nothing here can mark anything paid
  payment: (token: string, check = false) => publicCall<PublicPaymentState>('GET', `/public/proposals/${encodeURIComponent(token)}/payment${check ? '?check=1' : ''}`),
  pay: (token: string, b: { version: number; billing?: Record<string, string> }) => publicCall<PublicPaymentCheckout>('POST', `/public/proposals/${encodeURIComponent(token)}/payment`, b),
  verifyPayment: (token: string, b: { orderId: string; paymentId: string; signature: string }) => publicCall<PublicPaymentState>('POST', `/public/proposals/${encodeURIComponent(token)}/payment/verify`, b),
  paymentClosed: (token: string) => publicCall<PublicPaymentState>('POST', `/public/proposals/${encodeURIComponent(token)}/payment/closed`),
  invoice: (token: string) => publicCall<{ url: string; fileName: string }>('GET', `/public/proposals/${encodeURIComponent(token)}/invoice`),
  message: (token: string, message: string) => publicCall<PublicNegotiation>('POST', `/public/proposals/${encodeURIComponent(token)}/message`, { message })
};

export const proposalLink = (token: string) => `${window.location.origin}/proposal/${token}`;
