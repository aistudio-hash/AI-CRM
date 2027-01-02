import type { SupabaseClient } from '@supabase/supabase-js';
import type { HrMdReport, HrMdReportAccess, HrMdReportList } from '../../shared/hrMdReports.js';
import { AppError } from '../http/errors.js';
import { unwrap } from './base.js';

/** the database has not run the migration yet (PostgREST does not know the function) */
const isMissingFunction = (error: { code?: string; message?: string }) => error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '');

/** A row of hr_md_reports as the upload / open functions return it. */
export interface HrMdReportRow {
  id: string; kind: 'FILE' | 'LINK'; link_url: string | null; file_name: string | null; mime_type: string | null; size_bytes: number | null;
  storage_bucket: string; storage_path: string; storage_provider: 'R2' | 'SUPABASE' | null;
}

/** HR's reports to the Super Admin (20270719000100). Every call is a database function that decides from the caller's own login. */
export class HrMdReportRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error && isMissingFunction(error)) {
      throw new AppError('SERVICE_UNAVAILABLE', 'HR reports are not switched on yet. Ask the administrator to run the HR reports migration.');
    }
    return unwrap({ data, error }) as T;
  }

  /** nobody may do anything before the migration, so the menu entries simply stay hidden */
  async access(): Promise<HrMdReportAccess> {
    const { data, error } = await this.db.rpc('hr_md_report_access');
    if (error && isMissingFunction(error)) return { canSend: false, canRead: false };
    return unwrap({ data, error }) as HrMdReportAccess;
  }
  list(limit: number, offset: number) { return this.rpc<Pick<HrMdReportList, 'total' | 'unseen' | 'rows'>>('hr_md_reports_list', { p_limit: limit, p_offset: offset }); }
  beginUpload(title: string, note: string | null, fileName: string, mime: string, size: number) {
    return this.rpc<HrMdReportRow>('hr_md_report_begin_upload', { p_title: title, p_note: note, p_file_name: fileName, p_mime: mime, p_size: size });
  }
  pendingUpload(id: string) { return this.rpc<HrMdReportRow>('hr_md_report_pending_upload', { p_id: id }); }
  completeUpload(id: string, size: number, etag: string | null) { return this.rpc<HrMdReport>('hr_md_report_complete_upload', { p_id: id, p_size: size, p_etag: etag }); }
  async abortUpload(id: string): Promise<void> { await this.rpc('hr_md_report_abort_upload', { p_id: id }); }
  sendLink(title: string, note: string | null, url: string) { return this.rpc<HrMdReport>('hr_md_report_send_link', { p_title: title, p_note: note, p_url: url }); }
  update(id: string, title: string, note: string | null, url: string | null) {
    return this.rpc<HrMdReport>('hr_md_report_update', { p_id: id, p_title: title, p_note: note, p_url: url });
  }
  beginReplace(id: string, title: string, note: string | null, fileName: string, mime: string, size: number) {
    return this.rpc<HrMdReportRow>('hr_md_report_begin_replace', { p_id: id, p_title: title, p_note: note, p_file_name: fileName, p_mime: mime, p_size: size });
  }
  open(id: string) { return this.rpc<HrMdReportRow>('hr_md_report_open', { p_id: id }); }
}
