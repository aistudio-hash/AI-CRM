// AI Studio Phase 2c without a database: the shared schemas (the server's) for the people on a task, its checklist, blockers and notes.
// The database decides who may do each of them and checks every value again (supabase/tests/ai_studio_task_work_test.sql).
import {
  AI_STUDIO_BLOCKER_CATEGORIES, AI_STUDIO_BLOCKER_CATEGORY_LABELS, AI_STUDIO_TASK_PERSON_ROLES, AI_STUDIO_TASK_PERSON_ROLE_LABELS,
  aiStudioBlockerRaiseSchema, aiStudioBlockerResolveSchema, aiStudioChecklistAddSchema, aiStudioChecklistSetSchema, aiStudioTaskNoteSchema, aiStudioTaskPersonSchema
} from '../../shared/validation.js';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---- labels
check(AI_STUDIO_TASK_PERSON_ROLES.every(r => AI_STUDIO_TASK_PERSON_ROLE_LABELS[r].length > 0), 'every role on a task has a label');
check(AI_STUDIO_BLOCKER_CATEGORIES.every(c => AI_STUDIO_BLOCKER_CATEGORY_LABELS[c].length > 0), 'every kind of blocker has a label');
check(AI_STUDIO_BLOCKER_CATEGORIES.length === 9 && AI_STUDIO_BLOCKER_CATEGORIES.includes('TEST_ENV_UNAVAILABLE'), 'the nine kinds of the plan (§10.3)');

// ---- people
check(aiStudioTaskPersonSchema.safeParse({ profileId: uuid(1), role: 'REVIEWER' }).success, 'a person and a role');
check(!aiStudioTaskPersonSchema.safeParse({ profileId: uuid(1), role: 'OWNER' }).success, 'an unknown role is refused');
check(!aiStudioTaskPersonSchema.safeParse({ profileId: 'me', role: 'QA' }).success, 'the person is an id');
check(!aiStudioTaskPersonSchema.safeParse({ profileId: uuid(1), role: 'QA', approver: true }).success, 'nothing else is accepted');

// ---- checklist
check(aiStudioChecklistAddSchema.safeParse({ text: '  Write the migration ' }).data?.text === 'Write the migration', 'a step is trimmed');
check(!aiStudioChecklistAddSchema.safeParse({ text: '   ' }).success, 'an empty step is refused');
check(!aiStudioChecklistAddSchema.safeParse({ text: 'x'.repeat(301) }).success, 'a step has at most 300 characters');
check(aiStudioChecklistSetSchema.safeParse({ done: false }).success && !aiStudioChecklistSetSchema.safeParse({ done: 'yes' }).success, 'a step is done or not');

// ---- blockers
const b = aiStudioBlockerRaiseSchema.safeParse({ category: 'EXTERNAL_API', description: ' The API returns 500 ', needsFromId: '', needsTeam: '  ', expectedNextAction: 'Ask the vendor' });
check(b.success && b.data.description === 'The API returns 500' && b.data.needsFromId === null && b.data.needsTeam === null && b.data.expectedNextAction === 'Ask the vendor',
  'a blocker is trimmed; empty optional fields mean none', b);
check(!aiStudioBlockerRaiseSchema.safeParse({ category: 'WEATHER', description: 'Rain all day' }).success, 'an unknown kind is refused');
check(!aiStudioBlockerRaiseSchema.safeParse({ category: 'OTHER', description: 'x' }).success, 'a blocker is described (at least 3 characters)');
check(!aiStudioBlockerRaiseSchema.safeParse({ category: 'OTHER', description: 'x'.repeat(2001) }).success, 'and at most 2000');
check(!aiStudioBlockerRaiseSchema.safeParse({ category: 'OTHER', description: 'Waiting', needsFromId: 'someone' }).success, 'the person it waits for is an id');
check(!aiStudioBlockerRaiseSchema.safeParse({ category: 'OTHER', description: 'Waiting', needsTeam: 'x'.repeat(101) }).success, 'a team name has at most 100 characters');
check(!aiStudioBlockerRaiseSchema.safeParse({ category: 'OTHER', description: 'Waiting', raisedBy: uuid(2) }).success, 'who raised it is the database\'s to know');
check(aiStudioBlockerResolveSchema.safeParse({}).success && aiStudioBlockerResolveSchema.safeParse({ resolution: '' }).data?.resolution === null, 'a resolution is optional');
check(!aiStudioBlockerResolveSchema.safeParse({ resolution: 'x'.repeat(1001) }).success, 'and has at most 1000 characters');

// ---- notes
check(aiStudioTaskNoteSchema.safeParse({ note: 'Reviewed the first part', clientRequestId: 'note-0001-abcd' }).success, 'a note with a request key');
check(!aiStudioTaskNoteSchema.safeParse({ note: 'ok' }).success, 'a note has at least 3 characters');
check(!aiStudioTaskNoteSchema.safeParse({ note: 'Good note', clientRequestId: 'bad key' }).success, 'a malformed request key is refused');
check(!aiStudioTaskNoteSchema.safeParse({ note: 'Good note', progress: 50 }).success, 'a note does not change the progress');

console.log(`=== ${passed} AI STUDIO TASK WORK CHECKS PASSED ===`);
