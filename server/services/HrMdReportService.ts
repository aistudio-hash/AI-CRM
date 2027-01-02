import { hrMdReportLinkSchema, hrMdReportListSchema, hrMdReportOpenSchema, hrMdReportUpdateSchema, hrMdReportUploadSchema, type HrMdReport, type HrMdReportAccess, type HrMdReportList, type HrMdReportTicket } from '../../shared/hrMdReports.js';
import { uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { HrMdReportRepository, HrMdReportRow } from '../repositories/HrMdReportRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

/** A file opens through a link that works for 2 minutes. */
const FILE_URL_TTL_SECONDS = 120;
const PAGE_SIZE = 20;
const TABLE = 'hr_md_reports';

/**
 * HR's reports to the Super Admin (20270719000100). The database decides who may send and who may read; this layer validates the input, issues the
 * signed upload and view links AFTER the database allowed them, and looks at the stored file (it is there, its first bytes match its type) before
 * the report is sent. The same steps as AiStudioEvidenceService.
 */
export class HrMdReportService {
  constructor(private readonly repo: HrMdReportRepository, private readonly storage: StorageRepository) {}

  access(): Promise<HrMdReportAccess> { return this.repo.access(); }

  async list(query: unknown): Promise<HrMdReportList> {
    const { page } = parse(hrMdReportListSchema, query ?? {});
    return { ...(await this.repo.list(PAGE_SIZE, (page - 1) * PAGE_SIZE)), page, pageSize: PAGE_SIZE };
  }

  async beginUpload(body: unknown): Promise<HrMdReportTicket> {
    const i = parse(hrMdReportUploadSchema, body);
    return this.ticket(await this.repo.beginUpload(i.title, i.note, i.fileName, i.mimeType, i.sizeBytes), i);
  }

  /** Edits a sent report without a new file. */
  update(id: string, body: unknown): Promise<HrMdReport> {
    const i = parse(hrMdReportUpdateSchema, body);
    return this.repo.update(parse(uuidSchema, id), i.title, i.note, i.url ?? null);
  }

  /** A new file for a sent report: the same upload and completeUpload; the report changes only when the new file was checked. */
  async beginReplace(id: string, body: unknown): Promise<HrMdReportTicket> {
    const i = parse(hrMdReportUploadSchema, body);
    return this.ticket(await this.repo.beginReplace(parse(uuidSchema, id), i.title, i.note, i.fileName, i.mimeType, i.sizeBytes), i);
  }

  private async ticket(row: HrMdReportRow, i: { fileName: string; mimeType: string }): Promise<HrMdReportTicket> {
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

  /** The upload finished: check the stored file, then the report is sent and the Super Admin is told. */
  async completeUpload(id: string): Promise<HrMdReport> {
    const reportId = parse(uuidSchema, id);
    const row = await this.repo.pendingUpload(reportId);
    const object = await this.storage.inspectFile(row.storage_provider, row.storage_bucket, row.storage_path, row.mime_type ?? '');
    if (!object.exists) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The file did not finish uploading. Please try again.');
    }
    if (!object.matches) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The file content does not match its type. Upload the original Excel, CSV or PDF file.');
    }
    await this.storage.recordStored(reportId, row.storage_provider, { reference: object.reference, etag: object.etag }, TABLE);
    return this.repo.completeUpload(reportId, object.size, object.etag);
  }

  async abortUpload(id: string): Promise<null> {
    const row = await this.repo.pendingUpload(parse(uuidSchema, id)).catch(() => null);
    if (row) await this.discard(row);
    return null;
  }

  private async discard(row: HrMdReportRow) {
    await this.repo.abortUpload(row.id).catch(() => undefined);
    await this.storage.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => undefined);
  }

  sendLink(body: unknown): Promise<HrMdReport> {
    const i = parse(hrMdReportLinkSchema, body);
    return this.repo.sendLink(i.title, i.note, i.url);
  }

  /** The Google Sheet's own address, or a short-lived link to the file. The database marks it as seen when the Super Admin opens it. */
  async open(id: string, body: unknown): Promise<{ url: string }> {
    const reportId = parse(uuidSchema, id);
    const { action } = parse(hrMdReportOpenSchema, body ?? {});
    const row = await this.repo.open(reportId);
    if (row.kind === 'LINK') return { url: row.link_url! };
    return { url: await this.storage.signedDownloadUrl(row.storage_bucket, row.storage_path, FILE_URL_TTL_SECONDS, action === 'download' ? row.file_name ?? undefined : undefined, row.storage_provider) };
  }
}
