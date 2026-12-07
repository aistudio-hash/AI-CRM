import type {
  AiStudioProjectReleases, AiStudioRelease, AiStudioReleaseEnvironment, AiStudioReleaseEvent, AiStudioReleaseHistoryEntry, AiStudioReleaseHistoryKind,
  AiStudioReleaseStatus
} from '../../../shared/contracts';
import { istInputToIso } from '../../lib/aiStudioDeadline';

/**
 * Phase 6a (20270415001700): the words of the release records and the bodies they send. Kept apart from the component so it is tested
 * without a browser. Who may do what is the database's (`canEdit`, `canChangeItems`, `canApprove`, `canRecord`): the screen only offers
 * what it answered. Everything here is typed in by people; nothing is read from a deployment system.
 */

export const ENVIRONMENT_LABEL: Record<AiStudioReleaseEnvironment, string> = {
  DEVELOPMENT: 'Development', TESTING: 'Testing', STAGING: 'Staging', PRODUCTION: 'Production'
};
export const RELEASE_STATUS_LABEL: Record<AiStudioReleaseStatus, string> = {
  PLANNED: 'Planned', APPROVED: 'Approved', DEPLOYING: 'Deploying', DEPLOYED: 'Deployed', FAILED: 'Failed', ROLLED_BACK: 'Rolled back', VERIFIED: 'Verified'
};
export const RELEASE_STATUS_CLASS: Record<AiStudioReleaseStatus, string> = {
  PLANNED: 'border-slate-300 bg-slate-50 text-slate-700',
  APPROVED: 'border-blue-300 bg-blue-50 text-blue-800',
  DEPLOYING: 'border-amber-300 bg-amber-50 text-amber-800',
  DEPLOYED: 'border-indigo-300 bg-indigo-50 text-indigo-800',
  FAILED: 'border-red-300 bg-red-50 text-red-800',
  ROLLED_BACK: 'border-red-300 bg-red-50 text-red-800',
  VERIFIED: 'border-emerald-300 bg-emerald-50 text-emerald-800'
};
/** the button that records each event */
export const EVENT_BUTTON: Record<AiStudioReleaseEvent, string> = {
  APPROVED: 'Approve', ATTEMPTED: 'Deployment started', SUCCEEDED: 'Deployed', FAILED: 'Failed', VERIFICATION_PENDING: 'Waiting for verification',
  VERIFIED: 'Verified', ROLLED_BACK: 'Rolled back'
};
const HISTORY_LABEL: Record<AiStudioReleaseHistoryKind, string> = {
  CREATED: 'Created', EDITED: 'Changed', ITEM_ADDED: 'Task added', ITEM_REMOVED: 'Task removed', APPROVAL_WITHDRAWN: 'Approval withdrawn',
  APPROVED: 'Approved', ATTEMPTED: 'Deployment started', SUCCEEDED: 'Deployed', FAILED: 'Deployment failed', VERIFICATION_PENDING: 'Waiting for verification',
  VERIFIED: 'Verified', ROLLED_BACK: 'Rolled back'
};

/** "Task added CRM-0142 · Asha" */
export const historyLine = (e: Pick<AiStudioReleaseHistoryEntry, 'kind' | 'taskKey' | 'actorName'>): string =>
  `${HISTORY_LABEL[e.kind]}${e.taskKey ? ` ${e.taskKey}` : ''}${e.actorName ? ` · ${e.actorName}` : ''}`;

/** what the reader may record next, in the order the buttons are shown */
export function nextEvents(r: Pick<AiStudioRelease, 'status' | 'canApprove' | 'canRecord'>): AiStudioReleaseEvent[] {
  if (r.status === 'PLANNED') return r.canApprove ? ['APPROVED'] : [];
  if (!r.canRecord) return [];
  switch (r.status) {
    case 'APPROVED': return ['ATTEMPTED'];
    case 'DEPLOYING': return ['SUCCEEDED', 'FAILED', 'ROLLED_BACK'];
    case 'FAILED': return ['ATTEMPTED', 'ROLLED_BACK'];
    case 'DEPLOYED': return ['VERIFIED', 'VERIFICATION_PENDING', 'ROLLED_BACK'];
    case 'VERIFIED': return ['ROLLED_BACK'];
    default: return [];
  }
}
/**
 * 20270415001800: what recording the event does to the release's tasks (a Production release only; null: nothing). The database does it;
 * this only says so before the button is pressed.
 */
export function eventEffect(r: Pick<AiStudioRelease, 'environment'>, e: AiStudioReleaseEvent): string | null {
  if (r.environment !== 'PRODUCTION') return null;
  switch (e) {
    case 'SUCCEEDED': return 'Its tasks waiting in Ready for release are marked Deployed.';
    case 'VERIFIED': return 'Its tasks can then be completed: a verified Production release is part of their definition of done.';
    case 'ROLLED_BACK': return 'The tasks this release marked Deployed go back to Ready for release (completed tasks stay completed).';
    default: return null;
  }
}

/** a failure and a rollback say what happened */
export const eventNeedsNote = (e: AiStudioReleaseEvent): boolean => e === 'FAILED' || e === 'ROLLED_BACK';

/** "3 tasks", "2 tasks (1 you cannot open)", "No task yet" */
export function itemsSummary(r: Pick<AiStudioRelease, 'items' | 'hiddenItems'>): string {
  const n = r.items.length + r.hiddenItems;
  if (n === 0) return 'No task yet';
  return `${n} task${n === 1 ? '' : 's'}${r.hiddenItems ? ` (${r.hiddenItems} you cannot open)` : ''}`;
}

/** where the release stands, in one sentence for the reader */
export function releaseStatusText(r: Pick<AiStudioRelease, 'status' | 'canApprove' | 'canRecord' | 'items' | 'hiddenItems'>): string {
  switch (r.status) {
    case 'PLANNED':
      if (r.items.length + r.hiddenItems === 0) return 'Add the tasks it ships, then it is approved.';
      return r.canApprove ? 'Waits for your approval.' : 'Waits for the project\'s lead to approve it.';
    case 'APPROVED': return r.canRecord ? 'Approved: record when the deployment starts.' : 'Approved: waits for the deployment.';
    case 'DEPLOYING': return 'Being deployed: record how it went.';
    case 'FAILED': return 'The deployment failed: try again or roll back.';
    case 'DEPLOYED': return 'Deployed: record the verification when it is checked.';
    case 'VERIFIED': return 'Deployed and verified.';
    case 'ROLLED_BACK': return 'Rolled back. Its tasks can go in a new release.';
  }
}

/** the tasks that could still be added to this release (candidates not in it) */
export const addableTasks = (data: Pick<AiStudioProjectReleases, 'candidates'>, r: Pick<AiStudioRelease, 'items'>) =>
  data.candidates.filter(c => !r.items.some(i => i.taskId === c.taskId));

export interface ReleaseDraft {
  version: string; environment: AiStudioReleaseEnvironment | ''; notes: string; plannedDate: string; responsibleId: string;
  knownLimitations: string; rollbackReference: string;
}
export const releaseDraft = (r?: AiStudioRelease): ReleaseDraft => ({
  version: r?.version ?? '', environment: r?.environment ?? '', notes: r?.notes ?? '', plannedDate: r?.plannedDate ?? '',
  responsibleId: r?.responsible?.id ?? '', knownLimitations: r?.knownLimitations ?? '', rollbackReference: r?.rollbackReference ?? ''
});
/** the body of a new release (projectId) or of a change (expectedVersion); the server's schema says what is missing */
export function releaseBody(d: ReleaseDraft, opts: { projectId?: string; expectedVersion?: number; clientRequestId?: string }) {
  return {
    ...(opts.projectId ? { projectId: opts.projectId } : {}),
    version: d.version.trim(),
    environment: d.environment,
    notes: d.notes.trim(),
    plannedDate: d.plannedDate,
    responsibleId: d.responsibleId,
    knownLimitations: d.knownLimitations.trim(),
    rollbackReference: d.rollbackReference.trim(),
    ...(opts.expectedVersion ? { expectedVersion: opts.expectedVersion } : {}),
    ...(opts.clientRequestId ? { clientRequestId: opts.clientRequestId } : {})
  };
}

/** the body of an event; the deployment time is typed in India time (blank: now) */
export function eventBody(event: AiStudioReleaseEvent, d: { note: string; deployedAt: string; rollbackReference: string }, expectedVersion: number,
  clientRequestId: string) {
  const at = event === 'SUCCEEDED' && d.deployedAt ? istInputToIso(d.deployedAt) : null;
  return {
    event,
    ...(d.note.trim() ? { note: d.note.trim() } : {}),
    ...(at ? { deployedAt: at } : {}),
    ...(event === 'ROLLED_BACK' && d.rollbackReference.trim() ? { rollbackReference: d.rollbackReference.trim() } : {}),
    expectedVersion,
    clientRequestId
  };
}

/** an answer the panel can draw (anything else: not switched on) */
export const isReleases = (x: unknown): x is AiStudioProjectReleases =>
  !!x && typeof x === 'object' && Array.isArray((x as AiStudioProjectReleases).releases) && Array.isArray((x as AiStudioProjectReleases).candidates);
