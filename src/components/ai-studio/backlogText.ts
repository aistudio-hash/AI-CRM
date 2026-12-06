/**
 * Phase 4d (20270414001200): the backlog form's draft and the body it sends (blank fields left out; the server's schema and the database
 * check it again). Kept apart from the dialogs so it is tested without a browser.
 */
export type BacklogDraft = { title: string; taskType: string; priority: string; estimateHours: string; dueDate: string; description: string };
export const BACKLOG_EMPTY: BacklogDraft = { title: '', taskType: 'FEATURE', priority: 'MEDIUM', estimateHours: '', dueDate: '', description: '' };

/** the body sent for a draft */
export function backlogBody(d: BacklogDraft, clientRequestId: string) {
  return {
    title: d.title, priority: d.priority, clientRequestId,
    ...(d.taskType ? { taskType: d.taskType } : {}),
    ...(d.estimateHours.trim() ? { estimateHours: d.estimateHours.trim() } : {}),
    ...(d.dueDate ? { dueDate: d.dueDate } : {}),
    ...(d.description.trim() ? { description: d.description } : {})
  };
}
