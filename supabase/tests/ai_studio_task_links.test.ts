// AI Studio Phase 2d without a database: the shared schemas (the server's) for links between tasks, subtasks and moving a task under another.
// The database decides who may link, refuses a dependency that goes in a circle and checks every value again (supabase/tests/ai_studio_task_links_test.sql).
import {
  AI_STUDIO_LINK_KINDS, AI_STUDIO_LINK_LABELS, aiStudioSubtaskCreateSchema, aiStudioTaskLinkSchema, aiStudioTaskParentSchema
} from '../../shared/validation.js';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---- labels
check(AI_STUDIO_LINK_KINDS.length === 3, 'three kinds of link: depends on, relates to, duplicate of');
check(AI_STUDIO_LINK_KINDS.every(k => AI_STUDIO_LINK_LABELS[k].OUT.length > 0 && AI_STUDIO_LINK_LABELS[k].IN.length > 0), 'every kind reads from both ends');
check(AI_STUDIO_LINK_LABELS.DEPENDS_ON.OUT === 'Waits for' && AI_STUDIO_LINK_LABELS.DEPENDS_ON.IN === 'Blocks', 'a dependency waits at one end and blocks at the other');

// ---- links
check(aiStudioTaskLinkSchema.safeParse({ other: 'CRM-0142', kind: 'DEPENDS_ON' }).success, 'a link to a task ID');
check(aiStudioTaskLinkSchema.safeParse({ other: uuid(7), kind: 'RELATES_TO' }).success, 'or to a task id');
check(aiStudioTaskLinkSchema.safeParse({ other: '  CRM-0142 ', kind: 'DUPLICATE_OF' }).data?.other === 'CRM-0142', 'the task ID is trimmed');
check(!aiStudioTaskLinkSchema.safeParse({ other: 'CRM-0142', kind: 'BLOCKS' }).success, 'an unknown kind is refused (blocking is the other end of a dependency)');
check(!aiStudioTaskLinkSchema.safeParse({ other: 'the login task', kind: 'RELATES_TO' }).success, 'a name is not a task ID');
check(!aiStudioTaskLinkSchema.safeParse({ other: 'CRM-0142', kind: 'RELATES_TO', createdBy: uuid(1) }).success, 'who made the link is the database\'s to know');

// ---- subtasks
const sub = aiStudioSubtaskCreateSchema.safeParse({ assigneeId: uuid(2), title: ' Write the tests ', dueDate: '', taskType: 'FEATURE', clientRequestId: 'sub-0001-abcd' });
check(sub.success && sub.data.title === 'Write the tests' && sub.data.dueDate === null && sub.data.priority === 'MEDIUM', 'a subtask is a task: trimmed, an empty deadline is none, medium priority', sub);
check(!aiStudioSubtaskCreateSchema.safeParse({ projectId: uuid(3), assigneeId: uuid(2), title: 'Elsewhere' }).success, 'a subtask takes its parent\'s project: none is accepted from the browser');
check(!aiStudioSubtaskCreateSchema.safeParse({ assigneeId: uuid(2), title: '' }).success, 'a subtask has a title');
check(!aiStudioSubtaskCreateSchema.safeParse({ title: 'Nobody' }).success, 'and an assignee');
check(!aiStudioSubtaskCreateSchema.safeParse({ assigneeId: uuid(2), title: 'Deep', parentTaskId: uuid(4) }).success, 'the parent is in the path, not the body');

// ---- the parent
check(aiStudioTaskParentSchema.safeParse({ parentId: uuid(5) }).success, 'a task goes under another by its id');
check(aiStudioTaskParentSchema.safeParse({ parentId: null }).success, 'null takes it out');
check(!aiStudioTaskParentSchema.safeParse({ parentId: 'CRM-0142' }).success, 'the screen turns a task ID into an id first');
check(!aiStudioTaskParentSchema.safeParse({}).success, 'the parent is always said, even when it is none');

console.log(`=== ${passed} AI STUDIO TASK LINKS CHECKS PASSED ===`);
