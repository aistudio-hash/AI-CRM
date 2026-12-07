import type { SupabaseClient } from '@supabase/supabase-js';
import type { TaskDeadlineResult, TaskDeletePreview, TaskDeleteResult, TaskNoteResult, TaskReopenResult } from '../../shared/contracts.js';
import { unwrap } from './base.js';

/**
 * Deleting a Task module task (20270220000100). The database function reads the caller from the login and decides whether they may delete it
 * (the Team Lead who gave it; the Department Head / Operations Head whose department and function it is in); nothing here names a role.
 */
export class WorkTaskRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  deletePreview(id: string) { return this.rpc<TaskDeletePreview>('work_task_delete_preview', { p_task: id }); }
  remove(id: string) { return this.rpc<TaskDeleteResult>('work_task_delete', { p_task: id }); }

  // 20270420000100: what the person who gave the task can do. The database function checks that the caller is that person.
  addNote(id: string, kind: string, body: string) { return this.rpc<TaskNoteResult>('work_task_add_note', { p_task: id, p_kind: kind, p_body: body }); }
  reopen(id: string, reason: string) { return this.rpc<TaskReopenResult>('work_task_reopen', { p_task: id, p_reason: reason }); }
  setDeadline(id: string, dueDate: string, reason: string | null) { return this.rpc<TaskDeadlineResult>('work_task_set_due', { p_task: id, p_due: dueDate, p_reason: reason }); }
}
