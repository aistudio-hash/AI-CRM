/**
 * Team tasks: the details of a task the signed-in person delegated and the Operations Head's task list (no database): what an update changed, whether the
 * task is on time / overdue / finished late, links in an update, "changes requested", the search / filters / sorting, and the rules of the giver's forms.
 */
import { localDateKey, type TaskNode, type TaskUpdateRecord } from '../../src/lib/workTasks.js';
import { awaitingChanges, extractLinks, taskTiming, withPrevious } from '../../src/components/tasks/taskInsights.js';
import { EMPTY_FILTERS, filterTasks, isNodeOverdue, lastActivity, departmentsOf } from '../../src/components/tasks/head/operationsTaskList.js';
import { taskDeadlineSchema, taskNoteSchema, taskReopenSchema } from '../../shared/validation.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return localDateKey(d); };

// ---- what each update changed (newest first, as the database returns them) ----
const upd = (id: string, status: TaskUpdateRecord['status'], progress: number, at: string): TaskUpdateRecord => ({
  id, at, authorId: 'e', authorName: 'Emp', status, progress, workCompleted: `done ${id}`, remainingWork: null, blockers: null, nextSteps: null, expectedCompletion: null, note: null, requestId: null
});
const history = [upd('u4', 'COMPLETED', 100, '2030-01-04T17:00:00Z'), upd('u3', 'IN_PROGRESS', 75, '2030-01-04T15:00:00Z'), upd('u2', 'IN_PROGRESS', 50, '2030-01-04T12:30:00Z'), upd('u1', 'IN_PROGRESS', 25, '2030-01-04T10:00:00Z')];
const steps = withPrevious(history);
check(steps.length === 4 && steps[0]!.update.id === 'u4' && steps[3]!.update.id === 'u1', 'every update is kept, newest first');
check(steps[3]!.prevStatus === 'ASSIGNED' && steps[3]!.prevProgress === 0, 'the first update replaced "Pending, 0%"');
check(steps[2]!.prevProgress === 25 && steps[2]!.prevStatus === 'IN_PROGRESS' && steps[1]!.prevProgress === 50, 'each later update shows the progress of the one before it');
check(steps[0]!.prevProgress === 75 && steps[0]!.prevStatus === 'IN_PROGRESS' && steps[0]!.update.status === 'COMPLETED', 'the completing update shows In progress 75% -> Completed 100%');
check(withPrevious([]).length === 0, 'no update, no history');

// ---- on time / overdue / late ----
check(taskTiming({ status: 'IN_PROGRESS', dueDate: day(-3), completedAt: null }).kind === 'OVERDUE' && taskTiming({ status: 'IN_PROGRESS', dueDate: day(-3), completedAt: null }).days === 3, 'past the deadline and not completed: overdue by 3 days');
check(taskTiming({ status: 'ASSIGNED', dueDate: day(-1), completedAt: null }).label === 'Overdue by 1 day', 'one day is not "1 days"');
check(taskTiming({ status: 'BLOCKED', dueDate: day(0), completedAt: null }).kind === 'DUE_TODAY', 'due today is not overdue');
check(taskTiming({ status: 'IN_PROGRESS', dueDate: day(4), completedAt: null }).kind === 'ON_TRACK', 'before the deadline: on track');
check(taskTiming({ status: 'COMPLETED', dueDate: day(-3), completedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() }).kind === 'DONE_ON_TIME', 'completed on the deadline day is on time');
check(taskTiming({ status: 'COMPLETED', dueDate: day(-5), completedAt: new Date(Date.now() - 86_400_000).toISOString() }).kind === 'DONE_LATE', 'completed after the deadline: finished late, never overdue');
check(taskTiming({ status: 'COMPLETED', dueDate: day(9), completedAt: new Date().toISOString() }).kind === 'DONE_ON_TIME', 'completed before the deadline is on time');
check(taskTiming({ status: 'IN_PROGRESS', dueDate: null, completedAt: null }).kind === 'NO_DEADLINE', 'no deadline, nothing to be late for');

// ---- links ----
const links = extractLinks('Report at https://drive.example.com/file/abc, and http://sheet.example.com/x.', 'again https://drive.example.com/file/abc', 'javascript:alert(1) ftp://nope.example.com notalink');
check(links.length === 2 && links.includes('https://drive.example.com/file/abc') && links.some(l => l.startsWith('http://sheet.example.com/x')), 'links are found once, without trailing punctuation', links);
check(extractLinks(null, undefined, 'no address here').length === 0 && !links.some(l => /javascript|ftp/.test(l)), 'only http and https addresses are links');

// ---- changes requested ----
const note = (kind: 'COMMENT' | 'CHANGES_REQUESTED' | 'REOPENED', at: string) => ({ id: 1, kind, body: 'x', at, authorId: 'm', authorName: 'Mgr', data: {} });
check(awaitingChanges([note('CHANGES_REQUESTED', '2030-01-05T10:00:00Z')], '2030-01-04T17:00:00Z') === true, 'changes asked after the last update: waiting for the employee');
check(awaitingChanges([note('CHANGES_REQUESTED', '2030-01-05T10:00:00Z')], '2030-01-05T11:00:00Z') === false, 'the employee updated afterwards: no longer waiting');
check(awaitingChanges([note('COMMENT', '2030-01-05T10:00:00Z')], null) === false && awaitingChanges([], null) === false, 'a comment alone asks for nothing');

// ---- the Operations Head's list ----
let n = 0;
const node = (o: Partial<TaskNode> & { who?: string; kids?: TaskNode[] }): TaskNode => {
  n += 1;
  return {
    id: `n${n}`, parentId: null, title: `Task ${n}`, description: null, assignmentNote: null, priority: 'MEDIUM', status: 'ASSIGNED', progress: 0, function: 'SUPPORT', handling: null,
    assignee: { id: `a${n}`, name: o.who ?? `Head ${n}`, role: 'DEPARTMENT_HEAD' }, assignedBy: { id: 'ceo', name: 'Ashwini' }, department: 'Wabastore', team: null,
    assignedAt: `2030-01-0${n}T09:00:00Z`, dueDate: null, completedAt: null, latestUpdate: null, children: o.kids ?? [], ...o
  } as TaskNode;
};
const leaf = node({ title: 'Leaf', who: 'Janvi Wari', progress: 60, status: 'IN_PROGRESS', latestUpdate: { note: 'working', at: '2030-02-01T10:00:00Z' } });
const a = node({ title: 'Share new customer list', who: 'Rutuja Turkewadkar', priority: 'HIGH', dueDate: day(-2), status: 'IN_PROGRESS', progress: 30, kids: [leaf], latestUpdate: { note: 'started', at: '2030-01-10T10:00:00Z' } });
const b = node({ title: 'Daily report', who: 'Aakanksha Bhavsar', department: 'D Talk', status: 'COMPLETED', progress: 100, dueDate: day(-9), completedAt: '2030-01-03T00:00:00Z' });
const c = node({ title: 'Collect feedback', who: 'Priya Shah', priority: 'LOW', dueDate: day(0), department: 'D Talk', progress: 10 });
const d = node({ title: 'Plan the campaign', who: 'Karan Mehta', priority: 'URGENT', dueDate: day(5), progress: 80, status: 'IN_PROGRESS' });
const e = node({ title: 'Archive old tickets', who: 'Neha Rao' });
const all = [a, b, c, d, e];
const titles = (l: TaskNode[]) => l.map(x => x.title);

check(isNodeOverdue(a) && !isNodeOverdue(b) && !isNodeOverdue(c) && !isNodeOverdue(e), 'overdue: past the due date and not completed (a completed task never)');
check(titles(filterTasks(all, EMPTY_FILTERS)).join() === titles(all).join(), 'no filter: every task, in the order the database gave');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, q: 'rutuja' })).join() === a.title, 'search by the employee\'s name');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, q: 'janvi' })).join() === a.title, 'a person lower in the chain finds the task they are part of');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, q: 'DAILY' })).join() === b.title, 'search by task title, any capitals');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, status: 'COMPLETED' })).join() === b.title, 'filter by status: Completed');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, status: 'ASSIGNED' })).join() === [c, e].map(x => x.title).join(), 'filter by status: Pending');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, status: 'OVERDUE' })).join() === a.title, 'filter by status: Overdue');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, department: 'D Talk' })).join() === [b, c].map(x => x.title).join(), 'filter by department');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, priority: 'URGENT' })).join() === d.title, 'filter by priority');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, deadline: 'TODAY' })).join() === c.title, 'deadline: due today');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, deadline: 'WEEK' })).join() === [c, d].map(x => x.title).join(), 'deadline: the next 7 days (today included)');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, deadline: 'NONE' })).join() === e.title, 'deadline: none set');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, deadline: 'OVERDUE' })).join() === a.title, 'deadline: overdue');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, department: 'D Talk', priority: 'LOW' })).join() === c.title, 'filters combine');
check(filterTasks(all, { ...EMPTY_FILTERS, q: 'nobody-with-this-name' }).length === 0, 'nothing matches: an empty list');
check(lastActivity(a) === '2030-02-01T10:00:00Z' && lastActivity(e) === e.assignedAt, 'the latest update is the newest anywhere in the chain, else the day it was given');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, sort: 'LATEST_UPDATE' }))[0] === a.title, 'sort by latest update: the task with the newest update first');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, sort: 'PROGRESS' })).join() === [b, d, a, c, e].map(x => x.title).join(), 'sort by progress, highest first');
check(titles(filterTasks(all, { ...EMPTY_FILTERS, sort: 'OVERDUE' }))[0] === a.title, 'sort by overdue: overdue tasks first');
check(departmentsOf(all).join() === 'D Talk,Wabastore', 'the department filter lists each department once');
check(all.length === 5 && titles(all)[0] === a.title, 'filtering never changes the list that was loaded');

// ---- the giver's forms use the server's rules ----
check(taskNoteSchema.safeParse({ kind: 'COMMENT', body: '  Please start with the oldest ones  ' }).success, 'a comment is accepted');
check(!taskNoteSchema.safeParse({ kind: 'COMMENT', body: 'ok' }).success && !taskNoteSchema.safeParse({ kind: 'COMMENT', body: 'x'.repeat(2001) }).success, 'a note needs 5 to 2000 characters');
check(!taskNoteSchema.safeParse({ kind: 'REOPENED', body: 'Pretend to reopen it' }).success && !taskNoteSchema.safeParse({ kind: 'APPROVED', body: 'Looks good to me' }).success, 'only comment, feedback or changes requested');
check(taskReopenSchema.safeParse({ reason: 'The summary misses Friday' }).success && !taskReopenSchema.safeParse({ reason: 'too short' }).success, 'a reopen needs a real reason');
check(taskDeadlineSchema.safeParse({ dueDate: '2030-03-01' }).success && taskDeadlineSchema.safeParse({ dueDate: '2030-03-01', reason: 'Customer asked' }).success && !taskDeadlineSchema.safeParse({ dueDate: '1 March' }).success, 'a deadline is YYYY-MM-DD, with an optional reason');

console.log(`=== ALL ${passed} TEAM TASK VIEW CHECKS PASSED ===`);
