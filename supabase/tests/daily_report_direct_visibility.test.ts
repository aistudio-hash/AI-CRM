/**
 * Daily reports, direct visibility through the hierarchy (20270401000100), no database: the query of the hierarchy view (the same schema the
 * API uses), the date filters (Today, Yesterday, Specific Date, Current Week, Previous Week, Custom Range) and Work Pending's 100-word limit.
 * Run: npm run test:unit
 */
import { DAILY_REPORT_FIELDS, dailyReportHierarchyQuerySchema, dailyReportRange, dailyReportWordProblem, reportSaveSchema } from '../../shared/validation.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const q = (v: Record<string, unknown>) => dailyReportHierarchyQuerySchema.safeParse(v);
const uuid = '7d3c9a8e-1b2f-4c5d-8e9f-0a1b2c3d4e5f';

// the query
check(q({ from: '2026-12-01', to: '2026-12-04' }).success, 'a date range is enough');
check(q({ from: '2026-12-01', to: '2026-12-04', departmentId: uuid, teamId: uuid, designation: 'Sales Executive', search: 'Rahul', status: 'PENDING' }).success, 'every filter together');
check(!q({ from: '2026-12-04', to: '2026-12-01' }).success, 'a range that ends before it starts is refused');
check(!q({ from: '2026-01-01', to: '2026-12-31' }).success, 'a range longer than 93 days is refused (the database refuses it too)');
check(q({ from: '2026-09-03', to: '2026-12-04' }).success && !q({ from: '2026-09-02', to: '2026-12-04' }).success, '93 days pass, 94 do not');
check(!q({ from: '2026-12-01', to: '2026-12-01', status: 'APPROVED' }).success, 'approval statuses are not a filter: only Submitted or Pending');
check(!q({ from: '2026-12-01', to: '2026-12-01', departmentId: 'abc' }).success, 'a department must be an id');
check(!q({ from: '2026-12-01', to: '2026-12-01', role: 'OPERATIONS_HEAD' }).success, 'the browser cannot send a role (strict)');
check(!q({ from: '2026-12-01', to: '2026-12-01', search: 'x'.repeat(101) }).success, 'the name search is at most 100 characters');

// the date filters (Friday 4 December 2026; weeks run Monday to Sunday)
const today = '2026-12-04';
check(JSON.stringify(dailyReportRange('TODAY', today)) === JSON.stringify({ from: today, to: today }), 'Today');
check(JSON.stringify(dailyReportRange('YESTERDAY', today)) === JSON.stringify({ from: '2026-12-03', to: '2026-12-03' }), 'Yesterday');
check(JSON.stringify(dailyReportRange('DATE', today, '2026-11-20')) === JSON.stringify({ from: '2026-11-20', to: '2026-11-20' }), 'Specific date');
check(JSON.stringify(dailyReportRange('THIS_WEEK', today)) === JSON.stringify({ from: '2026-11-30', to: today }), 'Current week: Monday to today');
check(JSON.stringify(dailyReportRange('LAST_WEEK', today)) === JSON.stringify({ from: '2026-11-23', to: '2026-11-29' }), 'Previous week: Monday to Sunday');
check(JSON.stringify(dailyReportRange('THIS_WEEK', '2026-11-30')) === JSON.stringify({ from: '2026-11-30', to: '2026-11-30' }), 'Current week on a Monday');
check(JSON.stringify(dailyReportRange('LAST_WEEK', '2026-12-06')) === JSON.stringify({ from: '2026-11-23', to: '2026-11-29' }), 'Previous week on a Sunday');
check(JSON.stringify(dailyReportRange('CUSTOM', today, undefined, { from: '2026-11-01', to: '2026-11-15' })) === JSON.stringify({ from: '2026-11-01', to: '2026-11-15' }), 'Custom date range');
check(JSON.stringify(dailyReportRange('LAST_WEEK', '2027-01-01')) === JSON.stringify({ from: '2026-12-21', to: '2026-12-27' }), 'across a year end');

// the three fields: Work Completed 150, Work Pending 100, Additional Note 50
check(DAILY_REPORT_FIELDS.map(f => f.maxWords).join('/') === '150/100/50', 'the three limits: 150 / 100 / 50 words');
check(dailyReportWordProblem('pendingWork', words(100)) === null && /at most 100 words \(now 101\)/.test(dailyReportWordProblem('pendingWork', words(101)) ?? ''), 'Work Pending: 100 words pass, 101 do not');
// a report without any assigned task is a valid report
const noTasks = reportSaveSchema.safeParse({ title: 'Daily report', reportDate: today, periodType: 'DAILY', periodStart: today, periodEnd: today, content: { workCompleted: words(12) } });
check(noTasks.success, 'a report with no assigned task is accepted (tasks are optional)');
const emptyTasks = reportSaveSchema.safeParse({ title: 'Daily report', reportDate: today, periodType: 'DAILY', periodStart: today, periodEnd: today, content: { assignedTasks: [], completedTasks: [], workCompleted: words(12) } });
check(emptyTasks.success, 'and so is one with empty task lists');

console.log(`\n${passed} daily report direct visibility checks passed`);
