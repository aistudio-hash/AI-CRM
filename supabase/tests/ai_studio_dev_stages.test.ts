// AI Studio Phase 2b without a database: the shared schemas (the server's) for moving a task, reassigning it and changing a rule per task type.
// The database decides who may make which move and checks every value again (supabase/tests/ai_studio_dev_stages_test.sql).
import {
  AI_STUDIO_DEV_STAGES, AI_STUDIO_DEV_STAGE_LABELS, AI_STUDIO_TASK_TYPES, aiStudioTaskMoveSchema, aiStudioTaskReassignSchema, aiStudioTypeRuleSchema
} from '../../shared/validation.js';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---- the stages
check(AI_STUDIO_DEV_STAGES.every(s => typeof AI_STUDIO_DEV_STAGE_LABELS[s] === 'string' && AI_STUDIO_DEV_STAGE_LABELS[s].length > 0), 'every stage has a label');
check(AI_STUDIO_DEV_STAGES.indexOf('IN_DEVELOPMENT') < AI_STUDIO_DEV_STAGES.indexOf('CODE_REVIEW')
      && AI_STUDIO_DEV_STAGES.indexOf('CODE_REVIEW') < AI_STUDIO_DEV_STAGES.indexOf('TESTING')
      && AI_STUDIO_DEV_STAGES.indexOf('TESTING') < AI_STUDIO_DEV_STAGES.indexOf('DONE'), 'the stages are in the order of the work');

// ---- a move
check(aiStudioTaskMoveSchema.safeParse({ stage: 'CODE_REVIEW' }).success, 'a move needs only the stage');
const full = aiStudioTaskMoveSchema.safeParse({ stage: 'IN_DEVELOPMENT', note: '  Handle the empty list  ', expectedVersion: '4', clientRequestId: 'move-0001-abcd' });
check(full.success && full.data.note === 'Handle the empty list' && full.data.expectedVersion === 4, 'the note is trimmed and the version is a whole number', full);
check(aiStudioTaskMoveSchema.safeParse({ stage: 'DONE', note: '' }).data?.note === null, 'an empty note means none');
check(!aiStudioTaskMoveSchema.safeParse({ stage: 'SHIPPED' }).success, 'an unknown stage is refused');
check(!aiStudioTaskMoveSchema.safeParse({}).success, 'a move without a stage is refused');
check(!aiStudioTaskMoveSchema.safeParse({ stage: 'DONE', note: 'x'.repeat(2001) }).success, 'a note of more than 2000 characters is refused');
check(!aiStudioTaskMoveSchema.safeParse({ stage: 'DONE', expectedVersion: 0 }).success, 'the version is at least 1');
check(!aiStudioTaskMoveSchema.safeParse({ stage: 'DONE', clientRequestId: 'short' }).success, 'a malformed request key is refused');
check(!aiStudioTaskMoveSchema.safeParse({ stage: 'DONE', clientRequestId: 'has spaces in it' }).success, 'a request key has no spaces');
check(!aiStudioTaskMoveSchema.safeParse({ stage: 'DONE', approverId: uuid(1) }).success, 'nothing else is accepted (who approves is the database\'s decision)');

// ---- reassigning
check(aiStudioTaskReassignSchema.safeParse({ assigneeId: uuid(2), reason: 'On leave this week' }).success, 'a reassignment names the person and why');
check(!aiStudioTaskReassignSchema.safeParse({ assigneeId: uuid(2), reason: ' x ' }).success, 'the reason has at least 3 characters');
check(!aiStudioTaskReassignSchema.safeParse({ assigneeId: uuid(2), reason: 'x'.repeat(501) }).success, 'and at most 500');
check(!aiStudioTaskReassignSchema.safeParse({ assigneeId: 'someone', reason: 'On leave' }).success, 'the person is an id');
check(!aiStudioTaskReassignSchema.safeParse({ assigneeId: uuid(2), reason: 'On leave', assigneeRole: 'TEAM_HEAD' }).success, 'nothing else is accepted');

// ---- the rules per task type
check(aiStudioTypeRuleSchema.safeParse({ needsQa: true }).success, 'one rule can change on its own');
check(!aiStudioTypeRuleSchema.safeParse({}).success, 'a change changes something');
check(!aiStudioTypeRuleSchema.safeParse({ needsQa: 'yes' }).success, 'a rule is true or false');
check(!aiStudioTypeRuleSchema.safeParse({ needsDeploy: true }).success, 'an unknown rule is refused');
check(AI_STUDIO_TASK_TYPES.includes('MAINTENANCE') && !(AI_STUDIO_TASK_TYPES as readonly string[]).includes('EPIC'), 'the rules are kept for the task types of Phase 2a');

console.log(`=== ${passed} AI STUDIO DEV STAGES CHECKS PASSED ===`);
