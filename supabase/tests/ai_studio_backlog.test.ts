// AI Studio Phase 4d, without a database: the backlog's form body and schemas, and the board's "not assigned" filter (the database decides who
// may add and give, and checks every field again: supabase/tests/ai_studio_backlog_test.sql).
import { aiStudioBacklogAddSchema, aiStudioBacklogAssignSchema, aiStudioBoardQuerySchema } from '../../shared/validation.js';
import { backlogBody } from '../../src/components/ai-studio/backlogText.js';
import { activeFilters, boardQuery, EMPTY_BOARD_FILTERS } from '../../src/components/ai-studio/boardText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const id = '11111111-1111-4111-8111-111111111111';
const draft = { title: 'Export to Excel', taskType: 'FEATURE', priority: 'HIGH', estimateHours: '', dueDate: '', description: '  ' };

// ---- the form's body
const body = backlogBody(draft, 'bl-request-0001');
check(JSON.stringify(body) === '{"title":"Export to Excel","priority":"HIGH","clientRequestId":"bl-request-0001","taskType":"FEATURE"}', 'blank fields are left out', body);
check(backlogBody({ ...draft, estimateHours: ' 6 ', dueDate: '2099-01-31' }, 'bl-request-0001').estimateHours === '6', 'the estimate as typed, trimmed');
check(aiStudioBacklogAddSchema.safeParse(body).success, 'the body passes the schema the server uses');
check(aiStudioBacklogAddSchema.parse(backlogBody({ ...draft, estimateHours: '6' }, 'bl-request-0001')).estimateHours === 6, 'the estimate becomes a number');

// ---- the add schema
check(!aiStudioBacklogAddSchema.safeParse({ ...body, assigneeId: id }).success, 'no assignee: nobody has it yet');
check(!aiStudioBacklogAddSchema.safeParse({ ...body, projectId: id }).success, 'the project comes from the address');
check(!aiStudioBacklogAddSchema.safeParse({ ...body, title: ' ' }).success, 'a title is needed');
check(!aiStudioBacklogAddSchema.safeParse({ ...body, taskType: 'PARTY' }).success, 'a task type from the list');
check(!aiStudioBacklogAddSchema.safeParse({ ...body, estimateHours: 1000 }).success, 'an estimate up to 999 hours');
check(!aiStudioBacklogAddSchema.safeParse({ ...body, clientRequestId: 'x' }).success, 'a request key of the right shape');
check(aiStudioBacklogAddSchema.parse({ title: 'Plain' }).priority === 'MEDIUM', 'Medium priority unless chosen');

// ---- the assign schema
check(aiStudioBacklogAssignSchema.safeParse({ assigneeId: id, expectedVersion: 3 }).success && aiStudioBacklogAssignSchema.safeParse({ assigneeId: id }).success,
  'a person, with or without the version');
check(!aiStudioBacklogAssignSchema.safeParse({ assigneeId: 'NONE' }).success && !aiStudioBacklogAssignSchema.safeParse({}).success, 'a person is needed');
check(!aiStudioBacklogAssignSchema.safeParse({ assigneeId: id, reason: 'x' }).success, 'nothing else is taken');

// ---- the board's person filter
check(aiStudioBoardQuerySchema.parse({ assignee: 'NONE' }).assignee === 'NONE', 'the board asks for the items nobody has');
check(!aiStudioBoardQuerySchema.safeParse({ assignee: 'nobody' }).success, 'or a person');
check(boardQuery({ ...EMPTY_BOARD_FILTERS, assignee: 'NONE' }, {}) === 'assignee=NONE' && activeFilters({ ...EMPTY_BOARD_FILTERS, assignee: 'NONE' }) === 1,
  'the screen sends it, and counts it as a filter', boardQuery({ ...EMPTY_BOARD_FILTERS, assignee: 'NONE' }, {}));

console.log(`=== AI STUDIO BACKLOG UNIT CHECKS PASSED (${passed}) ===`);
