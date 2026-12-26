import type { SupabaseClient } from '@supabase/supabase-js';
import type { MeetingSummaryDetails, MeetingSummaryFull, BaMeetingSummaryList } from '../../shared/contracts.js';
import type { MeetingSummaryCreate, MeetingSummaryUpdate } from '../../shared/validation.js';
import { unwrap } from './base.js';

export interface GeneratedSummary { summary: string; details: MeetingSummaryDetails; engineVersion: string }

/** AI Meeting Summary (20270623000100): every call is one database function that reads the caller from the login; they reach only their own records. */
export class MeetingSummaryRepository {
  constructor(private readonly db: SupabaseClient) {}
  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> { return unwrap(await this.db.rpc(fn, args)) as T; }
  list(q: { search?: string; page: number; pageSize: number }) { return this.rpc<BaMeetingSummaryList>('transcript_summary_list', { p_search: q.search || null, p_page: q.page, p_page_size: q.pageSize }); }
  get(id: string) { return this.rpc<MeetingSummaryFull>('transcript_summary_get', { p_id: id }); }
  create(p: Omit<MeetingSummaryCreate, 'associateName'>, generated: GeneratedSummary) { return this.rpc<MeetingSummaryFull>('transcript_summary_create', { p, p_generated: generated }); }
  regenerate(id: string, language: string, generated: GeneratedSummary) { return this.rpc<MeetingSummaryFull>('transcript_summary_regenerate', { p_id: id, p_language: language, p_generated: generated }); }
  update(id: string, p: MeetingSummaryUpdate) { return this.rpc<MeetingSummaryFull>('transcript_summary_update', { p_id: id, p }); }
}
