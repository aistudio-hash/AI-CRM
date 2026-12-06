// AI Studio Phase 2a without a database: the structured task fields as the form builds them and as the shared schemas (the server's) check them;
// the project details schema; the task ID reference. The database checks every value again (supabase/tests/ai_studio_task_fields_test.sql).
import {
  aiStudioProjectDetailsSchema, aiStudioTaskCreateFullSchema, aiStudioTaskCreateSchema, aiStudioTaskDetailsSchema, aiStudioTaskFieldsSchema, aiStudioTaskRefSchema
} from '../../shared/validation.js';
import { emptyTaskFields, newRequestId, repositoryLinksOf, taskFieldsFrom, taskFieldsPayload } from '../../src/components/ai-studio/taskFieldsDraft.js';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---- the form's draft -> the API body
check(JSON.stringify(taskFieldsPayload(emptyTaskFields())) === '{}', 'an untouched form sends no field');
const d = emptyTaskFields();
d.taskType = 'FEATURE'; d.complexity = 'LARGE'; d.estimateHours = '2.5'; d.businessObjective = '  Faster sign in  ';
d.acceptanceCriteria = 'Works on a phone\n\n  Shows errors  \n';
d.tech.branch = ' feature/x '; d.tech.pullRequestLinks = 'https://example.com/pr/1\n\nhttps://example.com/pr/2'; d.tech.expectedBehaviour = '   ';
const body = taskFieldsPayload(d);
check(body.taskType === 'FEATURE' && body.complexity === 'LARGE' && body.estimateHours === 2.5 && body.businessObjective === 'Faster sign in', 'the simple fields are trimmed and typed');
check(JSON.stringify(body.acceptanceCriteria) === JSON.stringify(['Works on a phone', 'Shows errors']), 'the criteria are one per line, blank lines dropped');
check(JSON.stringify(body.tech) === JSON.stringify({ branch: 'feature/x', pullRequestLinks: ['https://example.com/pr/1', 'https://example.com/pr/2'] }), 'only the technical sections that were filled are sent');
check(aiStudioTaskFieldsSchema.safeParse(body).success, 'and the shared schema accepts it');

// ---- a task's stored fields -> the edit form -> the same body
const stored = {
  taskType: 'BUG_FIX', complexity: 'SMALL', estimateHours: 6, businessObjective: 'Stop the crash', acceptanceCriteria: [{ text: 'No crash' }, { text: 'A test' }],
  tech: { references: 'Ticket 12', documentationLinks: ['https://example.com/doc'] }
} as any;
const back = taskFieldsPayload(taskFieldsFrom(stored));
check(back.taskType === 'BUG_FIX' && back.estimateHours === 6 && JSON.stringify(back.acceptanceCriteria) === '["No crash","A test"]'
      && JSON.stringify(back.tech) === JSON.stringify({ references: 'Ticket 12', documentationLinks: ['https://example.com/doc'] }), 'the edit form starts from what is stored, and sends it back unchanged');

// ---- the schemas (the server's)
const base = { projectId: uuid(1), assigneeId: uuid(2), title: 'A task' };
check(aiStudioTaskCreateFullSchema.safeParse({ ...base, ...body, clientRequestId: newRequestId() }).success, 'a request key from the browser has the accepted shape');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, clientRequestId: 'short' }).success, 'a malformed request key is refused');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, taskType: 'EPIC' }).success, 'an unknown task type is refused');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, estimateHours: 0.2 }).success && !aiStudioTaskCreateFullSchema.safeParse({ ...base, estimateHours: 1000 }).success,
  'the estimate is between half an hour and 999 hours');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, acceptanceCriteria: Array.from({ length: 21 }, (_, i) => `c${i}`) }).success, 'at most 20 acceptance criteria');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, tech: { secret: 'x' } }).success, 'an unknown technical section is refused');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, tech: { pullRequestLinks: ['javascript:alert(1)'] } }).success, 'a link must be http(s)');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, tech: { branch: 'main; rm -rf /' } }).success, 'a branch is a branch name only');
check(!aiStudioTaskCreateFullSchema.safeParse({ ...base, assigneeRole: 'TEAM_HEAD' }).success, 'nothing else is accepted (the body is strict)');
check(aiStudioTaskCreateSchema.safeParse(base).success && !aiStudioTaskCreateSchema.safeParse({ ...base, taskType: 'FEATURE' }).success,
  'the earlier form schema is unchanged (the new fields go through the full schema only)');
check(aiStudioTaskDetailsSchema.safeParse({ taskType: 'TESTING', expectedVersion: '3' }).data?.expectedVersion === 3, 'the version the window loaded is a whole number');
check(!aiStudioTaskDetailsSchema.safeParse({ expectedVersion: 0 }).success, 'and at least 1');

// ---- the task ID
for (const ok of ['CRM-0142', 'crm-1', 'AIQR-10000', uuid(3)]) check(aiStudioTaskRefSchema.safeParse(ok).success, `"${ok}" is a task reference`);
for (const bad of ['CRM', '0142', 'C-1', 'CRM-0142; drop', '../etc', '']) check(!aiStudioTaskRefSchema.safeParse(bad).success, `"${bad}" is not`);

// ---- the project's details
check(aiStudioProjectDetailsSchema.safeParse({ code: ' crm ' }).data?.code === 'CRM', 'a code is made capital and trimmed');
check(aiStudioProjectDetailsSchema.safeParse({ code: '' }).data?.code === null, 'an empty code means none');
for (const bad of ['C', '1CRM', 'CRM-1', 'ABCDEFGHIJK']) check(!aiStudioProjectDetailsSchema.safeParse({ code: bad }).success, `"${bad}" is not a project code`);
check(!aiStudioProjectDetailsSchema.safeParse({ repositoryLinks: Array.from({ length: 6 }, () => ({ url: 'https://example.com' })) }).success, 'at most 5 repository links');
check(JSON.stringify(repositoryLinksOf('Frontend https://example.com/fe\n\nhttps://example.com/be')) ===
      JSON.stringify([{ label: 'Frontend', url: 'https://example.com/fe' }, { label: '', url: 'https://example.com/be' }]), 'repository links: an optional label before each link');
check(aiStudioProjectDetailsSchema.safeParse({ repositoryLinks: repositoryLinksOf('Frontend https://example.com/fe') }).success, 'and the schema accepts them');
check(!aiStudioProjectDetailsSchema.safeParse({ repositoryLinks: repositoryLinksOf('ftp://example.com') }).success, 'a link that is not http(s) is refused');
check(new Set(Array.from({ length: 50 }, newRequestId)).size === 50, 'every form gets its own request key');

console.log(`=== ${passed} AI STUDIO TASK FIELDS CHECKS PASSED ===`);
