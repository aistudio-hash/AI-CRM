import { designInvoiceListSchema, designInvoiceOpenSchema, designInvoiceUploadSchema, type DesignInvoice, type DesignInvoiceList, type DesignInvoiceTicket } from '../../shared/designInvoices.js';
import { uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { DesignInvoiceRepository, DesignInvoiceRow } from '../repositories/DesignInvoiceRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

/** A file opens through a link that works for 2 minutes. */
const FILE_URL_TTL_SECONDS = 120;
const PAGE_SIZE = 20;
const TABLE = 'design_studio_invoices';

/**
 * Amuwa Design Studio's stored invoices (20270722000100). The database decides who may do anything; this layer validates the input, issues the signed
 * upload and view links AFTER the database allowed them, and looks at the stored file before the invoice is listed. The same steps as HrMdReportService.
 */
export class DesignInvoiceService {
  constructor(private readonly repo: DesignInvoiceRepository, private readonly storage: StorageRepository) {}

  async list(query: unknown): Promise<DesignInvoiceList> {
    const { page, search } = parse(designInvoiceListSchema, query ?? {});
    return { ...(await this.repo.list(search, PAGE_SIZE, (page - 1) * PAGE_SIZE)), page, pageSize: PAGE_SIZE };
  }

  async beginUpload(body: unknown): Promise<DesignInvoiceTicket> {
    const i = parse(designInvoiceUploadSchema, body);
    const row = await this.repo.beginUpload(i);
    try {
      const target = await this.storage.createUploadTarget(row.id, row.storage_bucket, row.storage_path, i.mimeType, TABLE);
      return {
        attachment: { id: row.id, name: i.fileName, mime: i.mimeType, size: Number(row.size_bytes) },
        bucket: row.storage_bucket, path: row.storage_path, provider: target.provider, token: target.token ?? '',
        ...(target.url ? { upload: { url: target.url, headers: target.headers ?? {} } } : {})
      };
    } catch (err) {
      await this.repo.abortUpload(row.id).catch(() => undefined);
      throw err;
    }
  }

  async completeUpload(id: string): Promise<DesignInvoice> {
    const invoiceId = parse(uuidSchema, id);
    const row = await this.repo.pendingUpload(invoiceId);
    const object = await this.storage.inspectFile(row.storage_provider, row.storage_bucket, row.storage_path, row.mime_type);
    if (!object.exists) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The file did not finish uploading. Please try again.');
    }
    if (!object.matches) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The file content does not match its type. Upload the original PDF, JPG or PNG file.');
    }
    await this.storage.recordStored(invoiceId, row.storage_provider, { reference: object.reference, etag: object.etag }, TABLE);
    return this.repo.completeUpload(invoiceId, object.size, object.etag);
  }

  async abortUpload(id: string): Promise<null> {
    const row = await this.repo.pendingUpload(parse(uuidSchema, id)).catch(() => null);
    if (row) await this.discard(row);
    return null;
  }

  private async discard(row: DesignInvoiceRow) {
    await this.repo.abortUpload(row.id).catch(() => undefined);
    await this.storage.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => undefined);
  }

  async open(id: string, query: unknown): Promise<{ url: string }> {
    const { action } = parse(designInvoiceOpenSchema, query ?? {});
    const row = await this.repo.open(parse(uuidSchema, id));
    return { url: await this.storage.signedDownloadUrl(row.storage_bucket, row.storage_path, FILE_URL_TTL_SECONDS, action === 'download' ? row.file_name : undefined, row.storage_provider) };
  }

  /** The file first, then the record: "deleted" is never said while the file is still there, and a second try finishes what a failed one left. */
  async remove(id: string): Promise<null> {
    const invoiceId = parse(uuidSchema, id);
    const row = await this.repo.open(invoiceId);
    const gone = await this.storage.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => false);
    if (!gone) throw new AppError('SERVICE_UNAVAILABLE', 'The invoice could not be deleted from storage. Please try again.');
    await this.repo.remove(invoiceId);
    return null;
  }
}
