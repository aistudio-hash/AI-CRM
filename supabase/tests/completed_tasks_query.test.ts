/**
 * Team Tasks, the Completed list (20270425000100): the query the API accepts (completedTasksQuerySchema) and what counts as an active task.
 * The database checks the same filters again; this is the first, cheap refusal.
 */
import { completedTasksQuerySchema } from '../../shared/validation';
import { isActiveTask } from '../../src/lib/workTasks';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const ok = (q: unknown) => completedTasksQuerySchema.safeParse(q);

check(ok({}).success && ok({}).data?.sort === 'LATEST' && ok({}).data?.page === 1 && ok({}).data?.pageSize === 15, 'no filters: latest first, page 1, 15 a page');
check(ok({ page: '3', pageSize: '25' }).data?.page === 3 && ok({ page: '3', pageSize: '25' }).data?.pageSize === 25, 'page numbers arrive as text in a query string and are read as numbers');
check(ok({ search: '  refund  ' }).data?.search === 'refund', 'the search is trimmed');
check(!ok({ search: 'x'.repeat(101) }).success, 'a search over 100 characters is refused');
check(ok({ priority: 'URGENT' }).success && !ok({ priority: 'SOON' }).success && !ok({ priority: 'urgent' }).success, 'the priority is one of the four');
check(ok({ sort: 'OLDEST' }).success && !ok({ sort: 'RANDOM' }).success, 'the sort is latest or oldest');
check(!ok({ page: '0' }).success && !ok({ page: '10001' }).success && !ok({ pageSize: '0' }).success && !ok({ pageSize: '101' }).success && !ok({ page: '1.5' }).success, 'the page and its size are whole numbers in range');
check(ok({ from: '2026-03-01', to: '2026-03-01' }).success && !ok({ from: '2026-03-02', to: '2026-03-01' }).success, 'a date range may not end before it starts');
check(!ok({ from: 'yesterday' }).success && !ok({ to: '2026-13-45' }).success, 'a date is a real YYYY-MM-DD date');
check(ok({ department: '4e578cd1-0d3a-4b59-a0f2-feee39cbfb01' }).success && !ok({ department: 'not-a-uuid' }).success, 'the department is an id');
check(!ok({ assigneeId: '4e578cd1-0d3a-4b59-a0f2-feee39cbfb01' }).success, 'a filter the list does not have is refused, not ignored');

check(isActiveTask({ status: 'ASSIGNED' }) && isActiveTask({ status: 'IN_PROGRESS' }) && isActiveTask({ status: 'BLOCKED' }) && isActiveTask({ status: 'NOT_COMPLETED' }), 'pending, in progress, blocked and not completed are active');
check(!isActiveTask({ status: 'COMPLETED' }), 'only a completed task leaves the active work');
console.log(`=== ${passed} COMPLETED TASKS QUERY CHECKS PASSED ===`);
