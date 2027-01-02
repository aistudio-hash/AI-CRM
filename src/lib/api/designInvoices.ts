import type { DesignInvoice, DesignInvoiceList, DesignInvoiceTicket, DesignInvoiceUpload } from '../../../shared/designInvoices';
import { api } from './client';

/** Amuwa Design Studio's stored invoices (20270722000100). */
export const designInvoicesApi = {
  list: (page: number, search?: string) => api.get<DesignInvoiceList>('/design-studio/invoices', { page: String(page), search: search || undefined }),
  beginUpload: (body: DesignInvoiceUpload) => api.post<DesignInvoiceTicket>('/design-studio/invoices', body),
  completeUpload: (id: string) => api.post<DesignInvoice>(`/design-studio/invoices/${id}/complete`, {}),
  abortUpload: (id: string) => api.post<null>(`/design-studio/invoices/${id}/abort`, {}),
  open: (id: string, action: 'view' | 'download') => api.get<{ url: string }>(`/design-studio/invoices/${id}/file`, { action }),
  remove: (id: string) => api.delete<null>(`/design-studio/invoices/${id}`)
};
