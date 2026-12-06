import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiStudioTaskEvidence } from '../../shared/contracts.js';
import { AppError } from '../http/errors.js';
import { unwrap } from './base.js';

/** the database has not run the migration yet (PostgREST does not know the function) */
const isMissingFunction = (error: { code?: string; message?: string }) => error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '');

/** A row of ai_studio_test_evidence_files as the upload / download functions return it. */
export interface AiStudioEvidenceRow {
  id: string;
  task_id: string;
  run_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  status: string;
  storage_bucket: string;
  storage_path: string;
  storage_provider: 'R2' | 'SUPABASE' | null;
}

/**
 * AI Studio Phase 5c (migration 20270414001500): the evidence files of a test result. Every call is a database function that decides from the
 * caller's own login: only the person who recorded a result adds its files, and whoever may open the task reads them. Nothing here names a person,
 * a task owner or a storage path.
 */
export class AiStudioEvidenceRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error && isMissingFunction(error)) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Evidence files are not switched on yet. Ask the administrator to run the AI Studio test evidence migration.');
    }
    return unwrap({ data, error }) as T;
  }

  /** null before the migration (the task window then offers no files) */
  async list(taskId: string): Promise<AiStudioTaskEvidence | null> {
    const { data, error } = await this.db.rpc('ai_studio_task_evidence', { p_task: taskId });
    if (error && isMissingFunction(error)) return null;
    return unwrap({ data, error }) as AiStudioTaskEvidence;
  }
  beginUpload(runId: string, fileName: string, mime: string, size: number) {
    return this.rpc<AiStudioEvidenceRow>('ai_studio_evidence_begin_upload', { p_run: runId, p_file_name: fileName, p_mime: mime, p_size: size });
  }
  pendingUpload(id: string) { return this.rpc<AiStudioEvidenceRow>('ai_studio_evidence_pending_upload', { p_file: id }); }
  completeUpload(id: string, size: number, etag: string | null) {
    return this.rpc<{ id: string; runId: string; name: string; mime: string; size: number }>('ai_studio_evidence_complete_upload', { p_file: id, p_size: size, p_etag: etag });
  }
  async abortUpload(id: string): Promise<void> { await this.rpc('ai_studio_evidence_abort_upload', { p_file: id }); }
  file(id: string) { return this.rpc<AiStudioEvidenceRow>('ai_studio_evidence_download', { p_file: id }); }
}
