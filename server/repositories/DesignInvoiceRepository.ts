import type { SupabaseClient } from '@supabase/supabase-js';
import type { z } from 'zod';
import type { DesignInvoice, DesignInvoiceList, designInvoiceUploadSchema } from '../../shared/designInvoices.js';
import { AppError } from '../http/errors.js';
import { unwrap } from './base.js';

/** A row of design_studio_invoices as the upload / open functions return it. */
export interface DesignInvoiceRow {
  id: string; file_name: string; mime_type: string; size_bytes: number; storage_bucket: string; storage_path: string; storage_provider: 'R2' | 'SUPABASE' | null;
}

/** Amuwa Design Studio's stored invoices (20270722000100). Every call is a database function that decides from the caller's own login. */
export class DesignInvoiceRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Invoice storage is not switched on yet. Ask the administrator to run the Design Studio invoices migration.');
    }
    return unwrap({ data, error }) as T;
  }
  list(search: string | undefined, limit: number, offset: number) { return this.rpc<Pick<DesignInvoiceList, 'total' | 'rows'>>('ds_invoices_list', { p_search: search || null, p_limit: limit, p_offset: offset }); }
  beginUpload(i: z.output<typeof designInvoiceUploadSchema>) {
    return this.rpc<DesignInvoiceRow>('ds_invoice_begin_upload', { p_title: i.title, p_number: i.invoiceNumber, p_client: i.clientName, p_date: i.invoiceDate, p_file_name: i.fileName, p_mime: i.mimeType, p_size: i.sizeBytes });
  }
  pendingUpload(id: string) { return this.rpc<DesignInvoiceRow>('ds_invoice_pending_upload', { p_id: id }); }
  completeUpload(id: string, size: number, etag: string | null) { return this.rpc<DesignInvoice>('ds_invoice_complete_upload', { p_id: id, p_size: size, p_etag: etag }); }
  async abortUpload(id: string): Promise<void> { await this.rpc('ds_invoice_abort_upload', { p_id: id }); }
  open(id: string) { return this.rpc<DesignInvoiceRow>('ds_invoice_open', { p_id: id }); }
  async remove(id: string): Promise<void> { await this.rpc('ds_invoice_delete', { p_id: id }); }
}
