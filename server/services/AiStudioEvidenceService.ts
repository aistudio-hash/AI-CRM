import type { AiStudioEvidenceUploadTicket, AiStudioTaskEvidence, ClientDocumentUrl } from '../../shared/contracts.js';
import { aiStudioEvidenceUploadSchema, clientFileQuerySchema, uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { AiStudioEvidenceRepository, AiStudioEvidenceRow } from '../repositories/AiStudioEvidenceRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

/** A file opens through a link that works for 2 minutes. */
const FILE_URL_TTL_SECONDS = 120;
const TABLE = 'ai_studio_test_evidence_files';

/**
 * AI Studio Phase 5c: the evidence files of a test result (screenshots and PDFs). The database decides who may add or open a file, from the
 * caller's own login; this layer validates the input (the same Zod rules as the screen), issues the signed upload and view links AFTER the database
 * allowed them, and looks at the stored object (it exists, its size, its first bytes match its type) before a file is accepted. The same steps as
 * PaymentProofService; it never takes a person, a task or a storage path from a request.
 */
export class AiStudioEvidenceService {
  constructor(
    private readonly repo: AiStudioEvidenceRepository,
    private readonly storage: StorageRepository
  ) {}

  list(taskId: string): Promise<AiStudioTaskEvidence | null> { return this.repo.list(parse(uuidSchema, taskId)); }

  async beginUpload(runId: string, body: unknown): Promise<AiStudioEvidenceUploadTicket> {
    const id = parse(uuidSchema, runId);
    const i = parse(aiStudioEvidenceUploadSchema, body);
    const row = await this.repo.beginUpload(id, i.fileName, i.mimeType, i.sizeBytes);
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
      throw new AppError('VALIDATION_ERROR', 'The file content does not match its type. Upload the original screenshot or PDF.');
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

  private async discard(row: AiStudioEvidenceRow) {
    await this.repo.abortUpload(row.id).catch(() => undefined);
    await this.storage.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => undefined);
  }

  /** A short-lived link, issued only if the database says this caller may open the task the file belongs to. */
  async fileUrl(id: string, query: unknown): Promise<ClientDocumentUrl> {
    const { action } = parse(clientFileQuerySchema, query ?? {});
    const row = await this.repo.file(parse(uuidSchema, id));
    const url = await this.storage.signedDownloadUrl(row.storage_bucket, row.storage_path, FILE_URL_TTL_SECONDS, action === 'download' ? row.file_name : undefined, row.storage_provider);
    return { url, expiresInSeconds: FILE_URL_TTL_SECONDS, fileName: row.file_name };
  }
}
