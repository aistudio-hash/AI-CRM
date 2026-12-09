/**
 * Team Tasks (no database): the update history with the previous status and progress, when work started, the completion details, overdue / delayed being
 * calculated, links in an update, the CEO's list (search, filters, sorts), and the forms' checks (the same schemas the API uses).
 */
import type { TaskNode, TaskUpdateRecord } from '../../src/lib/workTasks.js';
import {
  completionUpdate, deadlineState, deadlineText, lastActivityAt, linkParts, linksIn, matchesOps, nodeOverdue, NO_OPS_FILTERS, opsDepartments, peopleBelow, sortOps,
  withPrevious, workStartedAt
} from '../../src/components/tasks/teamTaskView.js';
import { taskDueDateSchema, taskNoteSchema, taskReopenSchema } from '../../shared/validation.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const TODAY = '2030-06-15';

// ---- the history ----------------------------------------------------------
let n = 0;
const upd = (o: Partial<TaskUpdateRecord>): TaskUpdateRecord => ({
  id: `u${++n}`, at: `2030-06-1${n}T10:00:00Z`, authorId: 'emp', authorName: 'Emma Employee', status: 'IN_PROGRESS', progress: 25, workCompleted: 'Started', remainingWork: null, blockers: null,
  nextSteps: null, expectedCompletion: null, note: null, requestId: null, ...o
});
const u1 = upd({ at: '2030-06-10T10:00:00Z', progress: 25, workCompleted: 'Started working' });
const u2 = upd({ at: '2030-06-11T12:30:00Z', progress: 50, workCompleted: 'Backend done' });
const u3 = upd({ at: '2030-06-12T15:00:00Z', progress: 75, status: 'BLOCKED', blockers: 'Waiting for the client' });
const u4 = upd({ at: '2030-06-13T17:00:00Z', progress: 100, status: 'COMPLETED', workCompleted: 'All done, see https://example.com/report.pdf.', nextSteps: 'Nothing left' });
const newestFirst = [u4, u3, u2, u1]; // the database sends the newest first
const h = withPrevious(newestFirst);
check(h.map(e => e.id).join() === [u1, u2, u3, u4].map(e => e.id).join(), 'the history is put oldest first whatever order it arrives in');
check(h[0]!.previousStatus === 'ASSIGNED' && h[0]!.previousProgress === 0, 'the first update replaced "Pending, 0%"');
check(h[1]!.previousProgress === 25 && h[1]!.previousStatus === 'IN_PROGRESS', 'each update shows the progress and status before it');
check(h[2]!.previousProgress === 50 && h[2]!.status === 'BLOCKED' && h[3]!.previousStatus === 'BLOCKED' && h[3]!.previousProgress === 75, 'including a change of status');
check(newestFirst[0] === u4 && newestFirst.length === 4, 'the input is not changed');
check(withPrevious([]).length === 0, 'no update: an empty history');
check(workStartedAt(newestFirst) === u1.at && workStartedAt([]) === null, 'work started is the first report; none before one');

check(completionUpdate(newestFirst, 'COMPLETED') === u4, 'the completion update is the latest Completed one');
check(completionUpdate(newestFirst, 'IN_PROGRESS') === null && completionUpdate([], 'COMPLETED') === null, 'there are no completion details until the task is completed');
const reopenedThenDone = [upd({ at: '2030-06-20T10:00:00Z', status: 'COMPLETED', progress: 100, workCompleted: 'Second time' }), u4];
check(completionUpdate(reopenedThenDone, 'COMPLETED')?.workCompleted === 'Second time', 'after a reopening the newest completion is shown');

// ---- delayed / overdue ----------------------------------------------------
const base = { dueDate: '2030-06-15', status: 'IN_PROGRESS' as const, completedAt: null as string | null };
check(deadlineState({ ...base, dueDate: null }, TODAY).kind === 'NO_DATE', 'no due date, no deadline state');
check(deadlineState(base, TODAY).kind === 'ON_TRACK' && deadlineText(deadlineState(base, TODAY)) === 'Due today', 'due today is not delayed');
const late = deadlineState({ ...base, dueDate: '2030-06-12' }, TODAY);
check(late.kind === 'OVERDUE' && late.daysLate === 3 && deadlineText(late) === 'Delayed · 3 days past the due date', 'past the due date and not completed is delayed', late);
check(deadlineState({ ...base, dueDate: '2030-06-12', status: 'ASSIGNED' }, TODAY).kind === 'OVERDUE' && deadlineState({ ...base, dueDate: '2030-06-12', status: 'BLOCKED' }, TODAY).kind === 'OVERDUE', 'pending and blocked tasks are delayed too');
check(deadlineState({ ...base, dueDate: '2030-06-18' }, TODAY).kind === 'ON_TRACK', 'a future date is on track');
const done = (completedAt: string) => deadlineState({ dueDate: '2030-06-12', status: 'COMPLETED', completedAt }, TODAY);
check(done('2030-06-12T08:00:00').kind === 'COMPLETED_ON_TIME' && done('2030-06-10T08:00:00').kind === 'COMPLETED_ON_TIME', 'completed by the due date: on time, never overdue');
check(done('2030-06-14T12:00:00').kind === 'COMPLETED_LATE', 'completed after the due date: completed late, not overdue');

// ---- links ----------------------------------------------------------------
check(JSON.stringify(linkParts('See https://example.com/a?b=1, then (http://x.org/y).')) === JSON.stringify([
  { text: 'See ' }, { text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' }, { text: ', then (' }, { text: 'http://x.org/y', href: 'http://x.org/y' }, { text: ').' }]), 'links are found and their trailing punctuation stays out');
check(linkParts('javascript:alert(1) and data:text/html,hi and ftp://x.y').every(p => !p.href), 'only http and https become links');
check(linkParts('no link here').length === 1 && linkParts('').length === 0, 'plain text stays plain');
check(linksIn('a https://a.io', null, 'b https://a.io https://b.io').join() === 'https://a.io,https://b.io', 'the deliverable links are listed once each');

// ---- the CEO's list -------------------------------------------------------
const node = (id: string, assignee: string, o: Partial<TaskNode> = {}): TaskNode => ({
  id, parentId: null, title: `Task ${id}`, description: null, assignmentNote: null, priority: 'MEDIUM', status: 'IN_PROGRESS', progress: 40, function: 'SUPPORT', handling: null,
  assignee: { id: `p-${assignee}`, name: assignee, role: 'TEAM_HEAD' }, assignedBy: { id: 'ceo', name: 'Ceo' }, department: 'Wabastore', team: null,
  assignedAt: '2030-06-01T09:00:00Z', dueDate: '2030-06-20', completedAt: null, latestUpdate: null, children: [], ...o
});
const a = node('a', 'Janvi Wari', { title: 'share new customer list', priority: 'HIGH', status: 'ASSIGNED', progress: 0, dueDate: '2030-06-15', assignedAt: '2030-06-05T09:00:00Z' });
const b = node('b', 'Rutuja Turkewadkar', { title: 'daily report', department: 'D Talk Corporation', status: 'COMPLETED', progress: 100, dueDate: '2030-06-05', completedAt: '2030-06-07T05:44:00Z',
  latestUpdate: { note: 'done', at: '2030-06-07T05:44:00Z' }, assignedAt: '2030-06-03T09:00:00Z' });
const c = node('c', 'Aakanksha Bhavsar', { title: 'daily report', department: 'Digitree Infotech', progress: 80, dueDate: '2030-06-10', assignedAt: '2030-06-04T09:00:00Z',
  latestUpdate: { note: 'working', at: '2030-06-08T09:00:00Z' },
  children: [node('c1', 'Mia Member', { parentId: 'c', progress: 30, latestUpdate: { note: 'Today I did x', at: '2030-06-14T11:00:00Z' }, assignee: { id: 'm', name: 'Mia Member', role: 'TEAM_MEMBER' } })] });
const d = node('d', 'Dev Head', { title: 'audit', priority: 'URGENT', status: 'BLOCKED', progress: 10, dueDate: null, assignedAt: '2030-06-02T09:00:00Z' });
const all = [a, b, c, d];
const ids = (f: Partial<typeof NO_OPS_FILTERS>) => all.filter(x => matchesOps(x, { ...NO_OPS_FILTERS, ...f }, TODAY)).map(x => x.id).join('');

check(nodeOverdue(c, TODAY) && !nodeOverdue(b, TODAY) && !nodeOverdue(a, TODAY) && !nodeOverdue(d, TODAY), 'overdue: past due and not completed (a completed task, a task due today and one with no date are not)');
check(ids({}) === 'abcd', 'no filter shows everything');
check(ids({ search: 'janvi' }) === 'a' && ids({ search: 'SHARE NEW' }) === 'a', 'search finds an employee by name and a task by title, whatever the case');
check(ids({ search: 'mia' }) === 'c', 'the search also looks at the people below (Mia works under Aakanksha)');
check(ids({ search: 'daily' }) === 'bc' && ids({ search: 'nobody' }) === '', 'a title can match several tasks; no match, no task');
check(ids({ status: 'COMPLETED' }) === 'b' && ids({ status: 'ASSIGNED' }) === 'a' && ids({ status: 'BLOCKED' }) === 'd', 'filter by status');
check(ids({ status: 'OVERDUE' }) === 'c', 'Overdue is a status filter too');
check(ids({ department: 'D Talk Corporation' }) === 'b' && ids({ department: 'Wabastore' }) === 'ad', 'filter by department');
check(ids({ priority: 'URGENT' }) === 'd' && ids({ priority: 'HIGH' }) === 'a', 'filter by priority');
check(ids({ deadline: 'TODAY' }) === 'a' && ids({ deadline: 'OVERDUE' }) === 'c' && ids({ deadline: 'NONE' }) === 'd', 'filter by deadline: today, overdue, none');
check(ids({ deadline: 'WEEK' }) === 'a', 'due within 7 days counts today onward, never the past');
check(ids({ status: 'IN_PROGRESS', department: 'Digitree Infotech', priority: 'MEDIUM', search: 'daily' }) === 'c', 'filters combine');
check(opsDepartments(all).join('|') === 'D Talk Corporation|Digitree Infotech|Wabastore', 'the department list has each once, sorted');

check(lastActivityAt(c) === '2030-06-14T11:00:00Z', 'the last activity of a task includes the people below it');
check(lastActivityAt(d) === d.assignedAt, 'a task nobody updated was last active when it was assigned');
check(peopleBelow(c) === 1 && peopleBelow(a) === 0, 'people below counts the chain');
const order = (s: Parameters<typeof sortOps>[1]) => sortOps(all, s, TODAY).map(x => x.id).join('');
check(order('LATEST_UPDATE') === 'cbad', 'sort by latest update (the member under c updated last)', order('LATEST_UPDATE'));
check(order('PROGRESS_HIGH') === 'bcda', 'sort by progress, highest first');
check(order('PROGRESS_LOW') === 'adcb', 'sort by progress, lowest first');
check(order('OVERDUE_FIRST') === 'cadb', 'overdue tasks first, then by due date (none last), finished ones last', order('OVERDUE_FIRST'));
check(order('NEWEST') === 'acbd', 'newest first follows the assigned date', order('NEWEST'));
check(all.map(x => x.id).join('') === 'abcd', 'sorting never changes the loaded list');

// ---- the forms use the API's own schemas ----------------------------------
check(taskNoteSchema.safeParse({ kind: 'FEEDBACK', body: '  Good work  ' }).success && (taskNoteSchema.parse({ kind: 'FEEDBACK', body: '  Good work  ' }).body === 'Good work'), 'a note is trimmed and accepted');
check(!taskNoteSchema.safeParse({ kind: 'SHOUT', body: 'Good work' }).success && !taskNoteSchema.safeParse({ kind: 'COMMENT', body: 'ab' }).success && !taskNoteSchema.safeParse({ kind: 'COMMENT', body: 'x'.repeat(2001) }).success, 'an unknown kind, a too short and a too long note are refused');
check(!taskNoteSchema.safeParse({ kind: 'COMMENT', body: 'Fine text', authorId: 'someone-else' }).success, 'the browser cannot name an author (unknown fields are refused)');
check(taskReopenSchema.safeParse({ reason: 'The figures are wrong' }).success && taskReopenSchema.safeParse({ reason: 'The figures are wrong', progress: 99 }).success, 'a reopening needs a reason; progress is optional');
check(!taskReopenSchema.safeParse({ reason: 'no' }).success && !taskReopenSchema.safeParse({ reason: 'The figures are wrong', progress: 100 }).success && !taskReopenSchema.safeParse({ reason: 'The figures are wrong', progress: -1 }).success && !taskReopenSchema.safeParse({ reason: 'The figures are wrong', progress: 50.5 }).success,
  'a short reason, 100%, a negative and a fractional progress are refused');
check(taskDueDateSchema.safeParse({ dueDate: '2030-07-01', reason: '' }).success && !taskDueDateSchema.safeParse({ dueDate: '1 July' }).success && !taskDueDateSchema.safeParse({}).success, 'the new due date must be a date');

console.log(`=== TEAM TASK VIEW TESTS PASSED (${passed}) ===`);
