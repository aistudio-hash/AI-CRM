/**
 * Task Reports > View Report (20270428000200), no database: the query schema the API uses (the browser sends only dates and paging), the service's use of it
 * (the employee id must be an id, nothing else reaches the database function), and the periods the window offers (office-time dates, today included).
 * Run: npm run test:unit
 */
import { employeeDailyReportsQuerySchema } from '../../shared/validation.js';
import { WorkReportService } from '../../server/services/WorkReportService.js';
import { periodRange, shiftDay } from '../../src/components/tasks/head/viewReportPeriod.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
const q = (v: Record<string, unknown>) => employeeDailyReportsQuerySchema.safeParse(v);
const uuid = '7d3c9a8e-1b2f-4c5d-8e9f-0a1b2c3d4e5f';

// the query
check(q({}).success && JSON.stringify(q({}).data) === JSON.stringify({ limit: 30, offset: 0 }), 'no filter is all time, 30 reports a page');
check(q({ from: '2026-12-01', to: '2026-12-04', limit: '20', offset: '40' }).success && q({ limit: '20', offset: '40' }).data?.limit === 20, 'query-string numbers are accepted');
check(q({ from: '2026-12-01' }).success && q({ to: '2026-12-01' }).success, 'a range may be open at either end');
check(!q({ from: '2026-12-04', to: '2026-12-01' }).success, 'a range that ends before it starts is refused');
check(q({ from: '2026-12-01', to: '2026-12-01' }).success, 'one day is a valid range');
check(!q({ from: '01-12-2026' }).success && !q({ to: 'yesterday' }).success, 'dates are YYYY-MM-DD');
check(!q({ limit: '0' }).success && !q({ limit: '101' }).success && q({ limit: '100' }).success, 'the page size is 1 to 100');
check(!q({ offset: '-1' }).success, 'the offset is never negative');
check(!q({ role: 'SUPER_ADMIN' }).success && !q({ departmentId: uuid }).success && !q({ employee: uuid }).success, 'the browser cannot send a role, a department or another employee (strict)');

// the service: validates, then one database call with exactly the employee, dates and paging
const sent: unknown[][] = [];
const repo = { employeeDailyReports: async (...a: unknown[]) => { sent.push(a); return { employee: null, reports: [] }; } };
const svc = new WorkReportService(repo as never);
await svc.employeeDailyReports(uuid, { from: '2026-12-01', to: '2026-12-04', limit: '10' });
check(sent.length === 1 && sent[0][0] === uuid && JSON.stringify(sent[0][1]) === JSON.stringify({ from: '2026-12-01', to: '2026-12-04', limit: 10, offset: 0 }), 'the service passes the employee id, the dates and the paging', sent);
let refused = 0;
for (const bad of [['not-an-id', {}], [uuid, { to: '2026-01-01', from: '2026-02-01' }], [uuid, { role: 'TEAM_HEAD' }], ["'; drop table x;--", {}]] as [string, unknown][]) {
  try { await svc.employeeDailyReports(bad[0], bad[1]); } catch { refused++; }
}
check(refused === 4 && sent.length === 1, 'an id that is not an id, a backwards range and an unknown field never reach the database', { refused, calls: sent.length });
await svc.employeeDailyReports(uuid, undefined);
check(sent.length === 2 && JSON.stringify(sent[1][1]) === JSON.stringify({ limit: 30, offset: 0 }), 'no query at all is all time');

// the periods (Friday 4 December 2026)
const today = '2026-12-04';
check(JSON.stringify(periodRange('today', today)) === JSON.stringify({ from: today, to: today }), 'Today');
check(JSON.stringify(periodRange('week', today)) === JSON.stringify({ from: '2026-11-28', to: today }), 'Last 7 Days: seven days with today');
check(JSON.stringify(periodRange('month', today)) === JSON.stringify({ from: '2026-11-05', to: today }), 'Last 30 Days: thirty days with today');
check(JSON.stringify(periodRange('all', today)) === '{}', 'All Time has no bounds');
check(shiftDay('2027-03-01', -1) === '2027-02-28' && shiftDay('2028-03-01', -1) === '2028-02-29' && shiftDay('2026-12-31', 1) === '2027-01-01', 'day arithmetic across month, leap year and year ends');
check(JSON.stringify(periodRange('week', '2027-01-03')) === JSON.stringify({ from: '2026-12-28', to: '2027-01-03' }), 'a week across the new year');

console.log(`EMPLOYEE DAILY REPORTS UNIT TESTS PASSED (${passed} checks)`);
