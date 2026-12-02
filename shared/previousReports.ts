import type { PreviousFinalStatus, PreviousReportItem, PreviousReportSource, PreviousStageKey, PreviousStageStatus } from './contracts.js';

/**
 * Previous Reports (20270326000100): the words and colours of each approval status. The statuses themselves come from the database
 * (work_reports_previous / ai_studio_reports_previous); this file only names them, so the screens and the tests use the same words.
 */
export const STAGE_STATUS_LABEL: Record<PreviousStageStatus, string> = {
  PENDING: 'Pending Approval',
  RESUBMITTED: 'Resubmitted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  RETURNED: 'Returned for Correction',
  FORWARDED: 'Forwarded to HR',
  AWAITING_PREVIOUS: 'Awaiting Previous Approval',
  NOT_APPLICABLE: 'Not Applicable'
};
export const FINAL_STATUS_LABEL: Record<PreviousFinalStatus, string> = {
  PENDING: 'Pending Approval',
  RESUBMITTED: 'Resubmitted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  RETURNED: 'Returned for Correction'
};
/** Green approved, amber pending, red rejected, blue resubmitted; orange returned, grey for "not yet / not applicable". */
export type StatusTone = 'green' | 'amber' | 'red' | 'blue' | 'orange' | 'grey';
export function statusTone(s: PreviousStageStatus | PreviousFinalStatus): StatusTone {
  switch (s) {
    case 'APPROVED': case 'FORWARDED': return 'green';
    case 'PENDING': return 'amber';
    case 'REJECTED': return 'red';
    case 'RESUBMITTED': return 'blue';
    case 'RETURNED': return 'orange';
    default: return 'grey';
  }
}

/** The column heading of each level, by report system (AI Studio has no weekly Operations Head review; other departments no HR forwarding). */
export function stageLabel(key: PreviousStageKey, source: PreviousReportSource): string {
  switch (key) {
    case 'TEAM_LEAD': return 'Team Lead Approval';
    case 'DEPARTMENT_HEAD': return source === 'AI_STUDIO' ? 'Department Head Approval' : 'Department Head Review';
    case 'OPERATIONS_HEAD': return 'Operations Head Review';
    case 'HR': return 'HR Forwarding';
  }
}

/** The levels to show as columns: every level that applies to at least one report on the page, in reporting order. */
export function stageColumns(items: Pick<PreviousReportItem, 'stages'>[], source: PreviousReportSource): PreviousStageKey[] {
  const order: PreviousStageKey[] = source === 'AI_STUDIO' ? ['TEAM_LEAD', 'DEPARTMENT_HEAD', 'HR'] : ['TEAM_LEAD', 'DEPARTMENT_HEAD', 'OPERATIONS_HEAD'];
  const used = order.filter(k => items.some(i => i.stages.some(s => s.key === k && s.status !== 'NOT_APPLICABLE')));
  // an empty page still shows the levels of its report system
  return items.length === 0 ? order : used;
}

/** The project / task cell: "No assigned task" for a report written without one. */
export function taskSummary(tasks: PreviousReportItem['tasks']): string {
  const named = tasks.filter(t => t.title);
  if (named.length === 0) return 'No assigned task';
  const first = named[0].project ? `${named[0].project}: ${named[0].title}` : String(named[0].title);
  return named.length === 1 ? first : `${first} +${named.length - 1} more`;
}
