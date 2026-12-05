import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentProof } from '../../shared/contracts.js';
import { unwrap } from './base.js';

/** A row of payment_proof_files as the upload / download functions return it. */
export interface PaymentProofRow {
  id: string;
  customer_id: string;
  uploader_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  status: string;
  source: 'SALES' | 'ACCOUNTS';
  storage_bucket: string;
  storage_path: string;
  storage_provider: 'R2' | 'SUPABASE' | null;
}

/**
 * Payment proofs (migration 20270406000100). Every call is a database function that decides from the caller's own login who may use the customer's
 * proofs (Sales for its own customers, Accounts once the customer reached it). Nothing here names a customer owner, a role or a storage path.
 */
export class PaymentProofRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  beginUpload(customerId: string, fileName: string, mime: string, size: number, paymentId: string | null) {
    return this.rpc<PaymentProofRow>('payment_proof_begin_upload', { p_customer: customerId, p_file_name: fileName, p_mime: mime, p_size: size, p_payment: paymentId });
  }
  pendingUpload(id: string) { return this.rpc<PaymentProofRow>('payment_proof_pending_upload', { p_file: id }); }
  completeUpload(id: string, size: number, etag: string | null) {
    return this.rpc<{ id: string; name: string; mime: string; size: number }>('payment_proof_complete_upload', { p_file: id, p_size: size, p_etag: etag });
  }
  async abortUpload(id: string): Promise<void> { await this.rpc('payment_proof_abort_upload', { p_file: id }); }
  list(customerId: string) { return this.rpc<PaymentProof[]>('payment_proofs_list', { p_customer: customerId }); }
  file(id: string) { return this.rpc<PaymentProofRow>('payment_proof_download', { p_file: id }); }
}
