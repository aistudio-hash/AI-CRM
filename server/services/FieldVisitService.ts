import type {
  ClientDocumentUrl, FieldLeadMyAddedList, FieldLeadQuickResult, FieldVisitAssignedList, FieldVisitLeadList, FieldVisitLeadQueue, FieldVisitLeadRoute, FieldVisitOverview, FieldVisitTelecaller, LeadVisit, LeadVisitList, LeadVisitPhotoTicket,
  SalesVisitAssignee, TrackingBoard, TrackingTrail, VisitTrackingState
} from '../../shared/contracts.js';
import {
  clientFileQuerySchema, fieldVisitAssignedQuerySchema, fieldVisitCancelSchema, fieldVisitLocationSchema, fieldVisitPhotoSchema, fieldVisitCompleteSchema, fieldVisitLeadsQuerySchema, fieldVisitListQuerySchema, fieldVisitScheduleSchema,
  fieldVisitStartSchema, fieldVisitUpdateSchema, salesVisitAssignSchema, uuidSchema,
  fieldVisitLeadAssignSchema, fieldVisitLeadQueueQuerySchema, fieldVisitTrackingBoardQuerySchema, fieldVisitTrackingIssueSchema,
  fieldVisitTrackingPointsSchema, fieldVisitTrackingStartSchema, fieldLeadQuickSchema, fieldLeadMyAddedQuerySchema
} from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { FieldVisitRepository, VisitPhotoRow } from '../repositories/FieldVisitRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

/** A visit photo is opened through a link that works for 2 minutes. */
const PHOTO_URL_TTL_SECONDS = 120;
const PHOTO_TABLE = 'lead_visit_photos';
const LEAD_PHOTO_TABLE = 'field_lead_photos';

export class FieldVisitService {
  constructor(
    private readonly repo: FieldVisitRepository,
    private readonly storage: StorageRepository
  ) {}

  overview(): Promise<FieldVisitOverview> { return this.repo.overview(); }
  leads(query: unknown): Promise<FieldVisitLeadList> { return this.repo.leads(parse(fieldVisitLeadsQuerySchema, query)); }
  assigned(query: unknown): Promise<FieldVisitAssignedList> { return this.repo.assigned(parse(fieldVisitAssignedQuerySchema, query)); }
  list(query: unknown): Promise<LeadVisitList> { return this.repo.list(parse(fieldVisitListQuerySchema, query)); }
  schedule(body: unknown): Promise<LeadVisit> { return this.repo.schedule(parse(fieldVisitScheduleSchema, body)); }
  update(id: string, body: unknown): Promise<LeadVisit> { return this.repo.update(parse(uuidSchema, id), parse(fieldVisitUpdateSchema, body)); }
  start(id: string, body: unknown): Promise<LeadVisit> { return this.repo.start(parse(uuidSchema, id), parse(fieldVisitStartSchema, body ?? {})); }
  complete(id: string, body: unknown): Promise<LeadVisit> { return this.repo.complete(parse(uuidSchema, id), parse(fieldVisitCompleteSchema, body)); }
  /** The device position, for a visit that was started without it. The database keeps the first position it has and refuses a visit that is not in progress. */
  recordLocation(id: string, body: unknown): Promise<LeadVisit> { return this.repo.recordLocation(parse(uuidSchema, id), parse(fieldVisitLocationSchema, body)); }

  // ---- the photo of a visit (a visit cannot be completed without one)
  /** Books the upload in the database (it checks the person, the visit, the type and the size), then hands out the one signed upload for it. */
  async photoBegin(visitId: string, body: unknown): Promise<LeadVisitPhotoTicket> {
    const i = parse(fieldVisitPhotoSchema, body);
    const row = await this.repo.photoBegin(parse(uuidSchema, visitId), i.fileName, i.mimeType, i.sizeBytes);
    try {
      const target = await this.storage.createUploadTarget(row.id, row.storage_bucket, row.storage_path, row.mime_type, PHOTO_TABLE);
      return {
        photo: { id: row.id, name: row.file_name, mime: row.mime_type, size: Number(row.size_bytes) },
        bucket: row.storage_bucket,
        path: row.storage_path,
        provider: target.provider,
        token: target.token ?? '',
        ...(target.url ? { upload: { url: target.url, headers: target.headers ?? {} } } : {})
      };
    } catch (err) {
      await this.repo.photoAbort(row.id).catch(() => undefined);
      throw err;
    }
  }

  /** The browser says the photo is stored: look at the stored object (exists, size, content matches its type), then finish. */
  async photoComplete(id: string) {
    const photoId = parse(uuidSchema, id);
    const row = await this.repo.photoPending(photoId);
    const object = await this.storage.inspectFile(row.storage_provider, row.storage_bucket, row.storage_path, row.mime_type);
    if (!object.exists) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The photo did not finish uploading. Please try again.');
    }
    if (!object.matches) {
      await this.discard(row);
      throw new AppError('VALIDATION_ERROR', 'The file content does not match its type. Please upload the original photo.');
    }
    try {
      const done = await this.repo.photoComplete(photoId, object.size, object.etag);
      await this.storage.recordStored(photoId, row.storage_provider, { reference: object.reference, etag: object.etag }, PHOTO_TABLE);
      return done;
    } catch (err) {
      await this.discard(row);
      throw err;
    }
  }

  async photoAbort(id: string): Promise<null> {
    const row = await this.repo.photoPending(parse(uuidSchema, id)).catch(() => null);
    if (row) await this.discard(row);
    return null;
  }

  private async discard(row: VisitPhotoRow) {
    await this.repo.photoAbort(row.id).catch(() => undefined);
    await this.storage.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => undefined);
  }

  /** A short-lived link, issued only if the database says this caller may see the visit the photo belongs to. */
  async photoUrl(id: string, query: unknown): Promise<ClientDocumentUrl> {
    const { action } = parse(clientFileQuerySchema, query ?? {});
    const row = await this.repo.photoFile(parse(uuidSchema, id));
    const url = await this.storage.signedDownloadUrl(row.storage_bucket, row.storage_path, PHOTO_URL_TTL_SECONDS, action === 'download' ? row.file_name : undefined, row.storage_provider);
    return { url, expiresInSeconds: PHOTO_URL_TTL_SECONDS, fileName: row.file_name };
  }

  cancel(id: string, body: unknown): Promise<LeadVisit> { return this.repo.cancel(parse(uuidSchema, id), parse(fieldVisitCancelSchema, body ?? {}).reason); }

  assignees(): Promise<SalesVisitAssignee[]> { return this.repo.assignees(); }
  assign(body: unknown) { return this.repo.assign(parse(salesVisitAssignSchema, body)); }
  cancelAssignment(leadId: string) { return this.repo.cancelAssignment(parse(uuidSchema, leadId)); }

  trackingStart(id: string, body: unknown): Promise<VisitTrackingState> { return this.repo.trackingStart(parse(uuidSchema, id), parse(fieldVisitTrackingStartSchema, body)); }
  trackingPoints(id: string, body: unknown): Promise<VisitTrackingState> { return this.repo.trackingPoints(parse(uuidSchema, id), parse(fieldVisitTrackingPointsSchema, body).points); }
  trackingIssue(id: string, body: unknown): Promise<VisitTrackingState> { return this.repo.trackingIssue(parse(uuidSchema, id), parse(fieldVisitTrackingIssueSchema, body).issue); }
  trackingStop(id: string): Promise<VisitTrackingState> { return this.repo.trackingStop(parse(uuidSchema, id)); }
  trackingBoard(query: unknown): Promise<TrackingBoard> { return this.repo.trackingBoard(parse(fieldVisitTrackingBoardQuerySchema, query).date); }
  trackingTrail(id: string): Promise<TrackingTrail> { return this.repo.trackingTrail(parse(uuidSchema, id)); }

  leadQueue(query: unknown): Promise<FieldVisitLeadQueue> { return this.repo.leadQueue(parse(fieldVisitLeadQueueQuerySchema, query)); }
  leadTelecallers(leadId: string): Promise<FieldVisitTelecaller[]> { return this.repo.leadTelecallers(parse(uuidSchema, leadId)); }
  leadAssign(leadId: string, body: unknown): Promise<FieldVisitLeadRoute> { return this.repo.leadAssign(parse(uuidSchema, leadId), parse(fieldVisitLeadAssignSchema, body)); }

  // ---- quick field lead capture (20270412000100): the photo of the card or banner, the lead, the creator's own list

  /** A single-use upload for the photo of a quick lead (the same private bucket and checks as visit photos). */
  async leadPhotoBegin(body: unknown): Promise<LeadVisitPhotoTicket> {
    const i = parse(fieldVisitPhotoSchema, body);
    const row = await this.repo.leadPhotoBegin(i.fileName, i.mimeType, i.sizeBytes);
    try {
      const target = await this.storage.createUploadTarget(row.id, row.storage_bucket, row.storage_path, row.mime_type, LEAD_PHOTO_TABLE);
      return {
        photo: { id: row.id, name: row.file_name, mime: row.mime_type, size: Number(row.size_bytes) },
        bucket: row.storage_bucket,
        path: row.storage_path,
        provider: target.provider,
        token: target.token ?? '',
        ...(target.url ? { upload: { url: target.url, headers: target.headers ?? {} } } : {})
      };
    } catch (err) {
      await this.repo.leadPhotoAbort(row.id).catch(() => undefined);
      throw err;
    }
  }

  /** The browser says the photo is stored: the stored object must exist and its content match its type. */
  async leadPhotoComplete(id: string) {
    const photoId = parse(uuidSchema, id);
    const row = await this.repo.leadPhotoPending(photoId);
    const object = await this.storage.inspectFile(row.storage_provider, row.storage_bucket, row.storage_path, row.mime_type);
    if (!object.exists || !object.matches) {
      await this.leadPhotoDiscard(row);
      throw new AppError('VALIDATION_ERROR', object.exists ? 'The file content does not match its type. Please take the photo again.' : 'The photo did not finish uploading. Please try again.');
    }
    try {
      const done = await this.repo.leadPhotoComplete(photoId, object.size, object.etag);
      await this.storage.recordStored(photoId, row.storage_provider, { reference: object.reference, etag: object.etag }, LEAD_PHOTO_TABLE);
      return done;
    } catch (err) {
      await this.leadPhotoDiscard(row);
      throw err;
    }
  }

  async leadPhotoAbort(id: string): Promise<null> {
    const row = await this.repo.leadPhotoPending(parse(uuidSchema, id)).catch(() => null);
    if (row) await this.leadPhotoDiscard(row);
    return null;
  }

  private async leadPhotoDiscard(row: VisitPhotoRow) {
    await this.repo.leadPhotoAbort(row.id).catch(() => undefined);
    await this.storage.remove(row.storage_bucket, [row.storage_path], row.storage_provider).catch(() => undefined);
  }

  /** A short-lived link to a quick lead's photo, if the database says this caller may see it (it audits every look). */
  async leadPhotoUrl(leadId: string): Promise<ClientDocumentUrl> {
    const row = await this.repo.leadPhotoFile(parse(uuidSchema, leadId));
    const url = await this.storage.signedDownloadUrl(row.storage_bucket, row.storage_path, PHOTO_URL_TTL_SECONDS, undefined, row.storage_provider);
    return { url, expiresInSeconds: PHOTO_URL_TTL_SECONDS, fileName: row.file_name };
  }

  quickLead(body: unknown): Promise<FieldLeadQuickResult> { return this.repo.quickLead(parse(fieldLeadQuickSchema, body)); }
  myAddedLeads(query: unknown): Promise<FieldLeadMyAddedList> { return this.repo.myAddedLeads(parse(fieldLeadMyAddedQuerySchema, query ?? {})); }
}
