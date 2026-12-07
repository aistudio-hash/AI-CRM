import type { TaskDeadlineResult, TaskDeletePreview, TaskDeleteResult, TaskNoteResult, TaskReopenResult } from '../../shared/contracts.js';
import { taskDeadlineSchema, taskNoteSchema, taskReopenSchema, uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { WorkTaskRepository } from '../repositories/WorkTaskRepository.js';

/** Task module deletion: the id is validated here; who may delete is decided by the database function. */
export class WorkTaskService {
  constructor(private readonly repo: WorkTaskRepository) {}

  deletePreview(id: string): Promise<TaskDeletePreview> { return this.repo.deletePreview(parse(uuidSchema, id)); }
  remove(id: string): Promise<TaskDeleteResult> { return this.repo.remove(parse(uuidSchema, id)); }

  /** Comment, feedback or changes requested by the person who gave the task (the database function says whether the caller is that person). */
  addNote(id: string, body: unknown): Promise<TaskNoteResult> {
    const input = parse(taskNoteSchema, body);
    return this.repo.addNote(parse(uuidSchema, id), input.kind, input.body);
  }
  reopen(id: string, body: unknown): Promise<TaskReopenResult> { return this.repo.reopen(parse(uuidSchema, id), parse(taskReopenSchema, body).reason); }
  setDeadline(id: string, body: unknown): Promise<TaskDeadlineResult> {
    const input = parse(taskDeadlineSchema, body);
    return this.repo.setDeadline(parse(uuidSchema, id), input.dueDate, input.reason || null);
  }
}
