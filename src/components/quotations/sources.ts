import { useEffect, useState } from 'react';
import type { ClientDocumentUrl, QuotationDetail, ServicePrice } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi, customersApi, quotationsApi, type BaQuotationBody } from '../../lib/api/endpoints';

/** What the quotation editor shows about the client it is for. */
export interface QuotationClient {
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  details: string;
  requirements: string | null;
  /** the services the client asked for (codes), offered as "Add the services the client asked for" */
  services: string[];
}
export interface ClientOption { id: string; name: string; company: string | null }

/**
 * Where the editor reads and writes a quotation. The Business Associate's quotations go through its own endpoints (they also move the
 * contact along its stages); every other role's through /quotations. Both return the full quotation with its approval and journey.
 */
export interface QuotationSource {
  /** the client picker: the BA's contacts, or the leads and customers the person works on (searched) */
  searchable: boolean;
  pickerLabel: string;
  useClients(search: string): { items: ClientOption[] | null; error: string | null };
  client(key: string): Promise<QuotationClient | null>;
  keyOf(q: QuotationDetail): string;
  prices(): Promise<ServicePrice[]>;
  get(id: string): Promise<QuotationDetail>;
  create(key: string, body: BaQuotationBody): Promise<QuotationDetail>;
  save(id: string, body: BaQuotationBody): Promise<QuotationDetail>;
  ai(id: string, instructions?: string): Promise<QuotationDetail>;
  review(id: string): Promise<QuotationDetail>;
  revise(id: string): Promise<QuotationDetail>;
  finalize(id: string): Promise<QuotationDetail>;
  file(id: string, action: 'view' | 'download'): Promise<ClientDocumentUrl>;
}

/** A Business Associate endpoint answers in the BA shape: read the full quotation (approval, journey) after it. */
const full = (p: Promise<{ id: string }>) => p.then(d => quotationsApi.get(d.id));

export const baQuotationSource: QuotationSource = {
  searchable: false,
  pickerLabel: 'Choose one of your contacts…',
  useClients() {
    const [items, setItems] = useState<ClientOption[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
      businessAssociateApi.contacts({ page: 1, pageSize: 100 }).then(r => setItems(r.items.map(c => ({ id: c.id, name: c.name, company: c.company ?? null }))), err => (setError(errorMessage(err)), setItems([])));
    }, []);
    return { items, error };
  },
  client: key => businessAssociateApi.contact(key).then(c => ({
    name: c.name, company: c.company ?? null, phone: c.phone ?? null, email: c.email ?? null,
    details: [c.address, c.profile.industry, c.profile.productsServices].filter(Boolean).join(' · '), requirements: c.requirements ?? null, services: c.services.map(s => s.code)
  }), () => null),
  keyOf: q => q.contactId ?? '',
  prices: () => businessAssociateApi.prices(),
  get: id => quotationsApi.get(id),
  create: (key, body) => full(businessAssociateApi.createQuotation(key, body)),
  save: (id, body) => full(businessAssociateApi.saveQuotation(id, body)),
  ai: (id, i) => full(businessAssociateApi.aiQuotation(id, i)),
  review: id => full(businessAssociateApi.reviewQuotation(id)),
  revise: id => full(businessAssociateApi.reviseQuotation(id)),
  finalize: id => full(businessAssociateApi.finalizeQuotation(id)),
  file: (id, action) => quotationsApi.file(id, action)
};

export const companyQuotationSource: QuotationSource = {
  searchable: true,
  pickerLabel: 'Choose a lead or customer…',
  useClients(search: string) {
    const [items, setItems] = useState<ClientOption[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
      let live = true;
      const t = setTimeout(() => {
        customersApi.list({ page: 1, pageSize: 20, search: search.trim() || undefined, sort: 'createdAt', order: 'desc' })
          .then(r => live && setItems(r.items.map(c => ({ id: c.id, name: c.name, company: c.company }))), err => live && (setError(errorMessage(err)), setItems([])));
      }, 250);
      return () => { live = false; clearTimeout(t); };
    }, [search]);
    return { items, error };
  },
  client: key => customersApi.get(key).then(c => ({ name: c.name, company: c.company, phone: c.phone, email: c.email, details: c.notes || '', requirements: null, services: [] }), () => null),
  keyOf: q => q.customerId,
  prices: () => businessAssociateApi.prices(),
  get: id => quotationsApi.get(id),
  create: (key, body) => quotationsApi.create(key, body),
  save: (id, body) => quotationsApi.save(id, body),
  ai: (id, i) => quotationsApi.ai(id, i),
  review: id => quotationsApi.review(id),
  revise: id => quotationsApi.revise(id),
  finalize: id => quotationsApi.finalize(id),
  file: (id, action) => quotationsApi.file(id, action)
};
