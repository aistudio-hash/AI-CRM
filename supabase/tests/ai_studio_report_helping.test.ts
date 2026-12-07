// AI Studio Phase 7b, without a database: the words for a task of someone else the person helped on, in the form and in the report
// (which tasks and entries those are is the database's: supabase/tests/ai_studio_report_helping_test.sql).
import { helpingSummaryText, helpingText } from '../../src/components/ai-studio/reportEntryText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

check(helpingText('AI Member 2B') === "Helping · AI Member 2B's task", 'a helped task says whose it is');
check(helpingText(null) === "Helping on someone else's task" && helpingText(undefined) === "Helping on someone else's task" && helpingText('') === "Helping on someone else's task",
  'without a name (the task has nobody now): still marked');
check(helpingSummaryText(1) === 'Helped on 1 task of other people (not counted as completed or in progress)', 'one task');
check(helpingSummaryText(3) === 'Helped on 3 tasks of other people (not counted as completed or in progress)', 'several tasks');
check(helpingSummaryText(0) === null && helpingSummaryText(undefined) === null, 'none, or an answer from before the migration: nothing said');

console.log(`=== AI STUDIO REPORT HELPING TESTS PASSED (${passed}) ===`);
