// AI Studio Phase 8a (20270415002300, D14), without a database: the cancel and restore payloads the server accepts, and the words for a
// cancelled task (who may cancel or restore, and when, is the database's: supabase/tests/ai_studio_cancelled_tasks_test.sql).
import { aiStudioTaskCancelSchema, aiStudioTaskRestoreSchema, aiStudioTasksQuerySchema } from '../../shared/validation.js';
import { AI_STUDIO_TASK_STATUSES } from '../../shared/contracts.js';
import { cancelHistoryLabel, cancelReasonError, cancelledByText, noActions } from '../../src/components/ai-studio/taskCancelText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

// the cancel request
const cancel = (v: unknown) => aiStudioTaskCancelSchema.safeParse(v);
check(cancel({ reason: '  The client dropped it.  ', expectedVersion: '4', clientRequestId: 'abcDEF12-_x' }).success, 'a reason, the version and a request key');
const trimmed = cancel({ reason: '  The client dropped it.  ' });
check(trimmed.success && trimmed.data.reason === 'The client dropped it.' && trimmed.data.expectedVersion === undefined, 'the reason is trimmed; the version is optional');
check(!cancel({}).success && !cancel({ reason: '  ab ' }).success, 'a reason is required, at least 3 characters after trimming');
check(cancel({ reason: 'x'.repeat(1000) }).success && !cancel({ reason: 'x'.repeat(1001) }).success, 'at most 1000 characters');
check(!cancel({ reason: 'Not needed', clientRequestId: 'short' }).success && !cancel({ reason: 'Not needed', clientRequestId: 'has space 123' }).success, 'a malformed request key is refused');
check(!cancel({ reason: 'Not needed', expectedVersion: 0 }).success, 'the version is 1 or more');
check(!cancel({ reason: 'Not needed', status: 'CANCELLED' }).success && !cancel({ reason: 'Not needed', cancelledBy: 'x' }).success,
  'nothing else is accepted (the database decides the status and who cancelled it)');
check(cancelReasonError('') === 'Say why the task is cancelled (3 to 1000 characters).' && cancelReasonError('Not needed') === null, 'the form says the same as the server');

// the restore request
const restore = (v: unknown) => aiStudioTaskRestoreSchema.safeParse(v);
const empty = restore({ note: '' });
check(restore({}).success && empty.success && empty.data.note === null, 'a restore needs no note; an empty note is no note');
check(restore({ note: 'Back on the plan', expectedVersion: 3 }).success && !restore({ note: 'x'.repeat(1001) }).success, 'a note of at most 1000 characters');
check(!restore({ stage: 'DONE' }).success, 'the stage is not chosen by the browser (the one it had)');

// the list filter
check((AI_STUDIO_TASK_STATUSES as readonly string[]).includes('CANCELLED'), 'Cancelled is a status');
check(aiStudioTasksQuerySchema.safeParse({ scope: 'mine', status: 'CANCELLED' }).success, 'the task list can be filtered to the cancelled tasks');

// the words
check(cancelHistoryLabel({ action: 'CANCELLED', from: 'IN_DEVELOPMENT', fromStatus: 'IN_PROGRESS' }, 'IN_DEVELOPMENT', 'CANCELLED') === 'Cancelled · was In development',
  'the history: cancelled, and the stage it was at');
check(cancelHistoryLabel({ action: 'RESTORED', to: 'TESTING' }, 'CANCELLED', 'TESTING') === 'Restored · back to Testing', 'the history: restored, and to which stage');
check(cancelHistoryLabel(null, null, null) === 'Cancelled' && cancelHistoryLabel({ action: 'RESTORED', to: 'NOPE' }, null, null) === 'Restored',
  'without details: plain words, never an unknown stage');
check(cancelHistoryLabel({ action: 'CANCELLED' }, 'BACKLOG', 'CANCELLED') === 'Cancelled · was Backlog', 'the stage from the history row when the details have none');
const day = (iso: string) => iso.slice(0, 10);
check(cancelledByText('2026-12-05T06:30:00Z', 'Zoya Lead', day) === 'Cancelled on 2026-12-05 by Zoya Lead' && cancelledByText('2026-12-05T06:30:00Z', null, day) === 'Cancelled on 2026-12-05',
  'who cancelled it, when known');

// Phase 11: the sections of a cancelled task's window offer nothing (every "can..." flag off, at any depth; nothing else changed)
const section = { taskId: 't1', canSubmit: true, canDecide: true, rounds: [{ id: 'r1', canDecide: true, note: 'can stay' }], runs: [{ canAddTo: true, files: [{ canAdd: true }] }],
  count: 2, cancel: true, canonical: true, canLabel: 'not a flag' };
const ro = noActions(section);
check(!ro.canSubmit && !ro.canDecide && !ro.rounds[0].canDecide && !ro.runs[0].canAddTo && !ro.runs[0].files[0].canAdd, 'a cancelled task\'s section: every action flag off, at any depth');
check(ro.taskId === 't1' && ro.count === 2 && ro.rounds[0].note === 'can stay' && ro.cancel === true && ro.canonical === true && ro.canLabel === 'not a flag'
  && section.canSubmit === true, 'nothing else changes (not even a word starting "can" that is not a flag), and the original is untouched');
check(noActions(null) === null && JSON.stringify(noActions([1, 'x'])) === '[1,"x"]', 'empty and plain values pass through');

console.log(`=== ${passed} AI STUDIO CANCELLED TASKS UNIT CHECKS PASSED ===`);
