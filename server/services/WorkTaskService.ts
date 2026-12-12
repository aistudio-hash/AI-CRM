import type { CompletedTasksPage, TaskDeletePreview, TaskDeleteResult, TaskDueDateResult, TaskManagement, TaskNoteResult, TaskReopenResult } from '../../shared/contracts.js';
import { completedTasksQuerySchema, taskDueDateSchema, taskNoteSchema, taskReopenSchema, uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { WorkTaskRepository } from '../repositories/WorkTaskRepository.js';

/** Task module deletion: the id is validated here; who may delete is decided by the database function. */
export class WorkTaskService {
  constructor(private readonly repo: WorkTaskRepository) {}

  deletePreview(id: string): Promise<TaskDeletePreview> { return this.repo.deletePreview(parse(uuidSchema, id)); }
  remove(id: string): Promise<TaskDeleteResult> { return this.repo.remove(parse(uuidSchema, id)); }

  // Team Tasks management: validated here (the same schemas as the forms), authorised by the database function
  management(id: string): Promise<TaskManagement> { return this.repo.management(parse(uuidSchema, id)); }
  addNote(id: string, body: unknown): Promise<TaskNoteResult> { return this.repo.addNote(parse(uuidSchema, id), parse(taskNoteSchema, body)); }
  reopen(id: string, body: unknown): Promise<TaskReopenResult> { return this.repo.reopen(parse(uuidSchema, id), parse(taskReopenSchema, body)); }
  // Team Tasks: the Completed list; the filters are validated here, what the caller may read is decided by the database function
  completed(query: unknown): Promise<CompletedTasksPage> { return this.repo.completed(parse(completedTasksQuerySchema, query)); }
  setDueDate(id: string, body: unknown): Promise<TaskDueDateResult> { return this.repo.setDueDate(parse(uuidSchema, id), parse(taskDueDateSchema, body)); }
}
