import type { SupabaseClient } from '@supabase/supabase-js';
import type { CompletedTasksPage, TaskDeletePreview, TaskDeleteResult, TaskDueDateResult, TaskManagement, TaskNoteResult, TaskReopenResult } from '../../shared/contracts.js';
import type { CompletedTasksQuery, TaskDueDateInput, TaskNoteInput, TaskReopenInput } from '../../shared/validation.js';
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

  // ---- Team Tasks management (20270416000100): the database checks that the caller gave the task (or is above them) every time ----
  management(id: string) { return this.rpc<TaskManagement>('work_task_management', { p_task: id }); }
  addNote(id: string, input: TaskNoteInput) { return this.rpc<TaskNoteResult>('work_task_add_note', { p_task: id, p_kind: input.kind, p_body: input.body }); }
  reopen(id: string, input: TaskReopenInput) { return this.rpc<TaskReopenResult>('work_task_reopen', { p_task: id, p_reason: input.reason, p_progress: input.progress ?? null }); }
  // ---- Team Tasks: the Completed list (20270425000100): the database reads what the caller may see, filters, sorts and pages ----
  completed(q: CompletedTasksQuery) {
    const filters = { search: q.search || undefined, department: q.department, priority: q.priority, from: q.from, to: q.to, sort: q.sort, page: q.page, pageSize: q.pageSize };
    return this.rpc<CompletedTasksPage>('work_tasks_completed', { p_filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined)) });
  }
  setDueDate(id: string, input: TaskDueDateInput) { return this.rpc<TaskDueDateResult>('work_task_set_due_date', { p_task: id, p_due: input.dueDate, p_reason: input.reason ?? null }); }
}
