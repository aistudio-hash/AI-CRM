// AI Studio Phase 7a, without a database: the words of a daily report's entries of every kind, and the summary by kind
// (the entries themselves are the database's: supabase/tests/ai_studio_report_activity_test.sql).
import { entryHeading, kindsText, stageLabel } from '../../src/components/ai-studio/reportEntryText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const e = (over: Record<string, unknown>) => ({ status: 'IN_PROGRESS' as const, progress: 40, stageFrom: null, stageTo: null, ...over });

check(entryHeading(e({ kind: 'PROGRESS' })) === 'In progress · 40%' && entryHeading(e({})) === 'In progress · 40%', 'a progress update (and an entry without a kind) as before');
check(entryHeading(e({ kind: 'PROGRESS', status: 'COMPLETED', progress: 100 })) === 'Completed · 100%' && entryHeading(e({ status: 'ON_HOLD' })) === 'On hold · 40%',
  'completed and on hold as before');
check(entryHeading(e({ kind: 'STAGE', stageFrom: 'TESTING', stageTo: 'READY_FOR_RELEASE' })) === 'Stage moved · Testing → Ready for release', 'a stage move with its stages');
check(entryHeading(e({ kind: 'REVIEW', stageFrom: 'IN_DEVELOPMENT', stageTo: 'CODE_REVIEW' })) === 'Review · In development → Code review', 'a review step that moved the task');
check(entryHeading(e({ kind: 'QA', stageFrom: 'TESTING', stageTo: null })) === 'QA decision', 'a decision that did not move it');
check(entryHeading(e({ kind: 'STAGE', stageFrom: null, stageTo: 'DONE' })) === 'Stage moved · Done', 'only where it went');
check(['TEST', 'BLOCKER', 'HANDOVER', 'REOPENED', 'CONTRIBUTION'].map(k => entryHeading(e({ kind: k }))).join() === 'Test result,Blocker,Handover,Reopened,Contribution',
  'the other kinds are named, never as finished work');
check(stageLabel('CODE_REVIEW') === 'Code review' && stageLabel(null) === '' && stageLabel('SOMETHING_NEW') === 'SOMETHING_NEW', 'stage names, an unknown one as it is');
check(kindsText({ byKind: { PROGRESS: 2, STAGE: 1, TEST: 3 } }) === '2 progress updates · 1 stage move · 3 test results', 'the summary by kind, in a fixed order');
check(kindsText({ byKind: { PROGRESS: 4 } }) === null && kindsText({}) === null && kindsText({ byKind: {} }) === null,
  'only progress updates, or an answer from before the migration: nothing extra');
check(kindsText({ byKind: { REVIEW: 1 } }) === '1 review step', 'a single other kind is said');

console.log(`=== AI STUDIO REPORT ACTIVITY TESTS PASSED (${passed}) ===`);
