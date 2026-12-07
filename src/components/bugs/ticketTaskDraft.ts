import type { DevBug } from '../../../shared/contracts';
import type { AI_STUDIO_TASK_TYPES } from '../../../shared/validation';

type TaskType = (typeof AI_STUDIO_TASK_TYPES)[number];

/** The kind of work a ticket's category usually needs (the developer can change it). */
export const TICKET_TASK_TYPE: Record<string, TaskType | null> = {
  BUG: 'BUG_FIX', DATA_ISSUE: 'BUG_FIX', FEATURE_REQUEST: 'FEATURE', PERFORMANCE: 'IMPROVEMENT', UI_UX: 'UI_UX', SECURITY: 'SECURITY',
  INFRASTRUCTURE: 'INFRASTRUCTURE', INTEGRATION: 'FEATURE', ACCESS_LOGIN: 'MAINTENANCE', TECH_ASSISTANCE: 'MAINTENANCE', OTHER: null
};

export interface TicketTaskDraft {
  title: string; description: string; priority: string; taskType: TaskType | null; projectId: string; existingBehaviour: string; expectedBehaviour: string;
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * Phase 3b: the form for "Create a task from this ticket" starts from the ticket (the developer edits it before sending). Only the problem is
 * copied: not the reporter's name, the ticket's reference or its files (the link carries the reference; files stay on the ticket).
 */
export function ticketTaskDraft(b: Pick<DevBug, 'title' | 'description' | 'steps' | 'priority' | 'category' | 'projectId' | 'actualBehaviour' | 'expectedBehaviour'>): TicketTaskDraft {
  const description = [b.description?.trim(), b.steps?.trim() ? `Steps to reproduce:\n${b.steps.trim()}` : ''].filter(Boolean).join('\n\n');
  return {
    title: clip((b.title ?? '').trim(), 200),
    description: clip(description, 4000),
    priority: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(b.priority ?? '') ? (b.priority as string) : 'MEDIUM',
    taskType: TICKET_TASK_TYPE[b.category ?? ''] ?? null,
    projectId: b.projectId ?? '',
    existingBehaviour: clip((b.actualBehaviour ?? '').trim(), 4000),
    expectedBehaviour: clip((b.expectedBehaviour ?? '').trim(), 4000)
  };
}
