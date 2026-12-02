/**
 * Daily Report: Update Progress on an assigned task (20270326000100), no database. The one schema the form and the API use for both task records
 * (work tasks: submit_work_update, AI Studio: ai_studio_task_update), with the rules both database functions hold: Completed is 100%, otherwise 0-99%;
 * On Hold needs its reason; otherwise the work done. The daily report's own three fields are unchanged and never need a task.
 * Run: npm run test:unit
 */
import { dailyReportProblems, dailyTaskProgressSchema, reportSaveSchema, reportSubmitProblems } from '../../shared/validation.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
const ok = (v: unknown) => dailyTaskProgressSchema.safeParse(v);
const pathOf = (v: unknown) => { const r = ok(v); return r.success ? null : r.error.issues.map(i => i.path.join('.')); };
const base = { status: 'IN_PROGRESS', progress: 40, workCompleted: 'Updated forty accounts today', workPending: '', remarks: '' };

check(ok(base).success, 'In Progress with what was done is accepted');
check(ok({ ...base, progress: '60' }).success && (ok({ ...base, progress: '60' }) as { data: { progress: number } }).data.progress === 60, 'the progress may come from a number field (text)');
check(pathOf({ ...base, progress: 101 })?.includes('progress') && pathOf({ ...base, progress: -1 })?.includes('progress') && pathOf({ ...base, progress: 4.5 })?.includes('progress'),
  'progress is a whole number from 0 to 100');
check(pathOf({ ...base, progress: 100 })?.includes('status'), '100% must be Completed');
check(pathOf({ ...base, status: 'COMPLETED', progress: 80 })?.includes('progress'), 'Completed must be 100%');
check(ok({ ...base, status: 'COMPLETED', progress: 100 }).success, 'Completed at 100% with what was done is accepted');
check(pathOf({ ...base, status: 'ON_HOLD', remarks: 'short' })?.includes('remarks'), 'On Hold needs its reason (10 characters)');
check(ok({ ...base, status: 'ON_HOLD', workCompleted: '', remarks: 'Waiting for the client to send the logo' }).success, 'On Hold with a reason needs no work done');
check(pathOf({ ...base, workCompleted: 'did it' })?.includes('workCompleted'), 'otherwise the work done is needed (10 characters)');
check(pathOf({ ...base, status: 'ASSIGNED' })?.includes('status') && pathOf({ ...base, status: 'BLOCKED' })?.includes('status'), 'only In Progress, On Hold or Completed are chosen');
check(pathOf({ ...base, workPending: 'x'.repeat(601) })?.includes('workPending'), 'each answer is at most 600 characters');
check(!ok({ ...base, taskId: 'x', assigneeId: 'y' }).success, 'nothing else (no ids) is accepted: the server knows the task from the address and the person from the login');

// the report itself: no task needed, only Work Completed
const day = '2026-12-01';
check(reportSaveSchema.safeParse({ title: 'Daily report', reportDate: day, periodType: 'DAILY', periodStart: day, periodEnd: day, content: { workCompleted: 'Short draft' } }).success,
  'a report without any task can be saved');
check(Object.keys(reportSubmitProblems({ workCompleted: Array.from({ length: 12 }, (_, i) => `w${i}`).join(' ') })).length === 0, 'and submitted with only Work Completed (10+ words)');
check(!!dailyReportProblems({ workCompleted: '' }).workCompleted, 'Work Completed stays required');
console.log(`=== ${passed} DAILY REPORT PROGRESS UNIT CHECKS PASSED ===`);
