/**
 * Daily Report: Previous Reports (20270326000100), no database: the filter and edit schemas the screen and the API share, and the status words
 * and colours (green approved, amber pending, red rejected, blue resubmitted). Run: npm run test:unit
 */
import { previousReportEditSchema, previousReportsQuerySchema } from '../../shared/validation.js';
import { FINAL_STATUS_LABEL, STAGE_STATUS_LABEL, stageColumns, stageLabel, statusTone, taskSummary } from '../../shared/previousReports.js';
import type { PreviousReportStage } from '../../shared/contracts.js';

let passed = 0;
function check(cond: unknown, label: string) {
  if (!cond) { console.error(`FAILED: ${label}`); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

// filters
const q = previousReportsQuerySchema.parse({ from: '2027-01-01', to: '2027-01-31', status: 'APPROVED', search: ' call ', page: '2', pageSize: '20' });
check(q.page === 2 && q.pageSize === 20 && q.search === 'call' && q.status === 'APPROVED', 'the filters are parsed (query strings become numbers, the search is trimmed)');
check(previousReportsQuerySchema.parse({}).page === 1 && previousReportsQuerySchema.parse({}).pageSize === 10, 'page 1 of 10 by default');
check(!previousReportsQuerySchema.safeParse({ status: 'DRAFT' }).success, 'a draft is not a previous-report status');
check(!previousReportsQuerySchema.safeParse({ from: '2027-02-01', to: '2027-01-01' }).success, 'a reversed date range is refused');
check(!previousReportsQuerySchema.safeParse({ pageSize: 500 }).success, 'at most 50 a page');
check(!previousReportsQuerySchema.safeParse({ employeeId: 'x' }).success, 'no other parameter (no employee id from the browser)');
check(!previousReportsQuerySchema.safeParse({ search: 'x'.repeat(101) }).success, 'the search is at most 100 characters');

// edit
check(previousReportEditSchema.safeParse({ workCompleted: words(10), pendingWork: null, remarks: null, expectedRevision: 2 }).success, 'Work Completed with 10 words is enough');
check(!previousReportEditSchema.safeParse({ workCompleted: words(9) }).success, 'Work Completed needs at least 10 words');
check(!previousReportEditSchema.safeParse({ workCompleted: words(151) }).success, 'Work Completed at most 150 words');
check(!previousReportEditSchema.safeParse({ workCompleted: words(12), pendingWork: words(151) }).success, 'Work Pending within its limit');
check(!previousReportEditSchema.safeParse({ workCompleted: words(12), remarks: words(51) }).success, 'the Additional Note at most 50 words');
check(!previousReportEditSchema.safeParse({ workCompleted: words(12), reportDate: '2027-01-01' }).success, 'the report date cannot be changed (not accepted)');
check(!previousReportEditSchema.safeParse({ workCompleted: words(12), status: 'APPROVED' }).success, 'no approval status from the browser');

// words and colours
check(STAGE_STATUS_LABEL.PENDING === 'Pending Approval' && STAGE_STATUS_LABEL.RETURNED === 'Returned for Correction' && STAGE_STATUS_LABEL.AWAITING_PREVIOUS === 'Awaiting Previous Approval'
  && STAGE_STATUS_LABEL.NOT_APPLICABLE === 'Not Applicable' && STAGE_STATUS_LABEL.RESUBMITTED === 'Resubmitted' && FINAL_STATUS_LABEL.REJECTED === 'Rejected', 'the status words');
check(statusTone('APPROVED') === 'green' && statusTone('PENDING') === 'amber' && statusTone('REJECTED') === 'red' && statusTone('RESUBMITTED') === 'blue' && statusTone('FORWARDED') === 'green',
  'green approved, amber pending, red rejected, blue resubmitted');
check(stageLabel('HR', 'AI_STUDIO') === 'HR Forwarding' && stageLabel('DEPARTMENT_HEAD', 'WORK_REPORT') === 'Department Head Review' && stageLabel('OPERATIONS_HEAD', 'WORK_REPORT') === 'Operations Head Review',
  'the column headings');
const st = (key: PreviousReportStage['key'], status: PreviousReportStage['status']): PreviousReportStage => ({ key, status, by: null, at: null, comment: null, note: null });
check(stageColumns([{ stages: [st('TEAM_LEAD', 'PENDING'), st('DEPARTMENT_HEAD', 'NOT_APPLICABLE'), st('HR', 'AWAITING_PREVIOUS')] }], 'AI_STUDIO').join() === 'TEAM_LEAD,HR',
  'AI Studio Team Member: Team Lead and HR columns, no Department Head step');
check(stageColumns([], 'WORK_REPORT').join() === 'TEAM_LEAD,DEPARTMENT_HEAD,OPERATIONS_HEAD', 'other departments: Team Lead, Department Head, Operations Head');
check(taskSummary([]) === 'No assigned task' && taskSummary([{ id: '1', title: 'Calls', project: null }, { id: '2', title: 'Mails', project: null }]) === 'Calls +1 more'
  && taskSummary([{ id: '1', title: 'Logo', project: 'AIQR' }]) === 'AIQR: Logo', 'the project / task cell, and reports without a task');
console.log(`${passed} Previous Reports checks passed`);
