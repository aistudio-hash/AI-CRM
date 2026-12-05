import type { ClientDocumentUrl, PaymentProof, PaymentProofUploadTicket } from '../../shared/contracts.js';
import { clientFileQuerySchema, paymentProofUploadSchema, uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { PaymentProofRepository, PaymentProofRow } from '../repositories/PaymentProofRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

/** A proof is opened through a link that works for 2 minutes. */
const FILE_URL_TTL_SECONDS = 120;
const TABLE = 'payment_proof_files';

/**
 * The screenshot / PDF proof of a customer's payment (SALES-004, SALES-011). The database decides who may add or open a proof, from the caller's own
 * login; this layer validates the input (the same Zod rules as the screen), issues the signed upload and view links AFTER the database allowed them,
 * looks at the stored object before a file is accepted, and never accepts an owner, a source or a storage path from a request.
 */
export class PaymentProofService {
  constructor(
    private readonly repo: PaymentProofRepository,
    private readonly storage: StorageRepository
  ) {}

  list(customerId: string): Promise<PaymentProof[]> { return this.repo.list(parse(uuidSchema, customerId)); }

  /** Books the upload in the database (it checks the person, the customer, the type and the size), then hands out the one signed upload for it. */
  async beginUpload(customerId: string, body: unknown): Promise<PaymentProofUploadTicket> {
    const id = parse(uuidSchema, customerId);
    const i = parse(paymentProofUploadSchema, body);
    const row = await this.repo.beginUpload(id, i.fileName, i.mimeType, i.sizeBytes, i.paymentId ?? null);
    try {
      const target = await this.storage.createUploadTarget(row.id, row.storage_bucket, row.storage_path, row.mime_type, TABLE);
      return {
        attachment: { id: row.id, name: row.file_name, mime: row.mime_type, size: Number(row.size_bytes) },
        bucket: row.storage_bucket,
        path: row.storage_path,
        provider: target.provider,
        token: target.token ?? '',
        ...(target.url ? { upload: { url: target.url, headers: target.headers ?? {} } } : {})
      };
    } catch (err) {
      await this.repo.abortUpload(row.id).catch(() => undefined);
      throw err;
    }
  }

  /** The browser says the file is stored: look at the stored object (exists, size, content matches its type), then finish. */
  async completeUpload(id: string) {
    const fileId = parse(uuidSchema, id);
    const row = await this.repo.pendingUpload(fileId);
    const object = await this.storage.inspectFile(row.storage_provider, row.storage_bucket, row.storage_path, row.mime_type);
    if (!object.exists) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The file did not finish uploading. Please try again.');
    }
    if (!object.matches) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The file content does not match its type. Please upload the original screenshot or PDF.');
    }
    try {
      const done = await this.repo.completeUpload(fileId, object.size, object.etag);
      await this.storage.recordStored(fileId, row.storage_provider, { reference: object.reference, etag: object.etag }, TABLE);
      return done;
    } catch (err) {
      await this.discard(row);
      throw err;
    }
  }

  async abortUpload(id: string): Promise<null> {
    const row = await this.repo.pendingUpload(parse(uuidSchema, id)).catch(() => null);
    if (row) await this.discard(row);
    return null;
  }

  private async discard(row: PaymentProofRow) {
    await this.repo.abortUpload(row.id).catch(() => undefined);
    await this.storage.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => undefined);
  }

  /** A short-lived link, issued only if the database says this caller may use the customer the proof belongs to. */
  async fileUrl(id: string, query: unknown): Promise<ClientDocumentUrl> {
    const { action } = parse(clientFileQuerySchema, query ?? {});
    const row = await this.repo.file(parse(uuidSchema, id));
    const url = await this.storage.signedDownloadUrl(row.storage_bucket, row.storage_path, FILE_URL_TTL_SECONDS, action === 'download' ? row.file_name : undefined, row.storage_provider);
    return { url, expiresInSeconds: FILE_URL_TTL_SECONDS, fileName: row.file_name };
  }
}
