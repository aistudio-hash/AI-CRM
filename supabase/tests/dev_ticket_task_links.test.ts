// Developer tickets, Phase 3b, without a database: linking a ticket to a task, the task made from a ticket (the form's start and the schema),
// and what the reporter reads. The database decides who may link and who may give a task (supabase/tests/dev_ticket_task_links_test.sql).
import { bugTaskCreateSchema, bugTaskLinkSchema } from '../../shared/validation.js';
import { TICKET_TASK_TYPE, ticketTaskDraft } from '../../src/components/bugs/ticketTaskDraft.js';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---- linking
check(bugTaskLinkSchema.safeParse({ task: 'CRM-0142' }).success, 'a link by the task ID');
check(bugTaskLinkSchema.safeParse({ task: uuid(4), note: 'Same cause' }).success, 'or by its id, with a note');
check(bugTaskLinkSchema.safeParse({ task: ' crm-0142 ' }).data?.task === 'crm-0142', 'trimmed (the database ignores the letter case)');
check(!bugTaskLinkSchema.safeParse({ task: 'the discount task' }).success, 'a title is not a task ID');
check(!bugTaskLinkSchema.safeParse({ task: 'CRM-0142', note: 'n'.repeat(501) }).success, 'a note of at most 500 characters');
check(!bugTaskLinkSchema.safeParse({ task: 'CRM-0142', linkedBy: uuid(1) }).success, 'who links is the signed-in developer, never sent');

// ---- a task from a ticket
const ok = bugTaskCreateSchema.safeParse({ projectId: uuid(1), assigneeId: uuid(2), title: ' Fix the total ', priority: 'HIGH', taskType: 'BUG_FIX',
  tech: { existingBehaviour: 'The total ignores the discount', expectedBehaviour: 'The total takes it off' }, clientRequestId: 'bt-0123456789' });
check(ok.success && ok.data.title === 'Fix the total', 'a task made from a ticket is a task like any other', ok);
check(!bugTaskCreateSchema.safeParse({ projectId: uuid(1), title: 'No one' }).success, 'it needs a person');
check(!bugTaskCreateSchema.safeParse({ projectId: uuid(1), assigneeId: uuid(2), title: 'x', bugId: uuid(3) }).success, 'the ticket comes from the address, not the body');
check(!bugTaskCreateSchema.safeParse({ projectId: uuid(1), assigneeId: uuid(2), title: 'x', clientRequestId: 'bad key!' }).success, 'a malformed request key is refused');

// ---- the form's start
const bug = { title: 'Invoice total is wrong', description: 'The total ignores the discount line.', steps: '1. Add a discount\n2. Save', priority: 'URGENT' as const,
  category: 'BUG' as const, projectId: uuid(7), actualBehaviour: 'Total 1,000', expectedBehaviour: 'Total 900' };
const d = ticketTaskDraft(bug);
check(d.title === bug.title && d.priority === 'URGENT' && d.taskType === 'BUG_FIX' && d.projectId === uuid(7), 'title, priority, type and application come from the ticket', d);
check(d.description.startsWith('The total ignores') && d.description.includes('Steps to reproduce:\n1. Add a discount'), 'the description and the steps', d);
check(d.existingBehaviour === 'Total 1,000' && d.expectedBehaviour === 'Total 900', 'what happened and what was expected become the technical sections');
check(!JSON.stringify(d).includes('BUG-'), 'the ticket reference is not copied (the link carries it)');
const long = ticketTaskDraft({ ...bug, title: 't'.repeat(250), description: 'd'.repeat(5000), steps: null });
check(long.title.length === 200 && long.description.length === 4000, 'cut to the task\'s limits', { t: long.title.length, d: long.description.length });
check(bugTaskCreateSchema.safeParse({ projectId: uuid(1), assigneeId: uuid(2), title: long.title, description: long.description }).success, 'so the schema takes them');
const other = ticketTaskDraft({ ...bug, category: 'OTHER', priority: undefined, projectId: null, steps: null, actualBehaviour: null, expectedBehaviour: null });
check(other.taskType === null && other.priority === 'MEDIUM' && other.projectId === '' && !other.description.includes('Steps'), 'nothing invented when the ticket does not say', other);
check(Object.values(TICKET_TASK_TYPE).every(t => t === null || typeof t === 'string') && Object.keys(TICKET_TASK_TYPE).length === 11, 'every ticket category has a usual kind of work');

console.log(`=== ${passed} DEV TICKET TASK LINK CHECKS PASSED ===`);
