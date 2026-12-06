// Unit test of the work-arrangement form rules (src/lib/workArrangementRules.ts). The database decides (migration 20270414000100,
// supabase/tests/attendance_work_arrangements_test.sql); the form must refuse the same drafts with the same words, and send only the
// fields the chosen arrangement uses.
import { arrangementProblems, cleanDraft, daysText, type ArrangementDraft } from '../../src/lib/workArrangementRules';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exit(1); } passed++; console.log('ok -', name); };
const today = '2026-12-07';
const base: ArrangementDraft = { arrangement: 'OFFICE', primaryOffice: 'ulwe', extraOffices: [], remoteDays: [], fieldPunchOutAllowed: false, effectiveFrom: today, reason: 'works from Ulwe' };
const problems = (d: Partial<ArrangementDraft>) => arrangementProblems({ ...base, ...d }, today);
const has = (d: Partial<ArrangementDraft>, text: string) => problems(d).some(p => p.includes(text));

check(problems({}).length === 0, 'one office with an office, today and a reason: fine');
check(has({ arrangement: '' }, 'Choose a work arrangement'), 'an arrangement must be chosen');
check(has({ primaryOffice: null }, 'Choose the main office'), 'one office needs its office');
check(has({ arrangement: 'HYBRID', primaryOffice: null, remoteDays: [3] }, 'Choose the main office'), 'hybrid needs its main office');
check(has({ arrangement: 'REMOTE' }, 'Work from home has no office'), 'work from home with an office is refused');
check(problems({ arrangement: 'REMOTE', primaryOffice: null }).length === 0, 'work from home without an office: fine');
check(has({ extraOffices: ['pune'] }, 'Only "several offices" and hybrid'), 'one office has no extra offices');
check(has({ arrangement: 'MULTI_OFFICE' }, 'at least one extra office'), 'several offices needs an extra office');
check(has({ arrangement: 'MULTI_OFFICE', extraOffices: ['ulwe'] }, 'main office is already included'), 'the main office is not also an extra office');
check(problems({ arrangement: 'MULTI_OFFICE', extraOffices: ['pune', 'pune'] }).length === 0, 'several offices with one extra (repeated once): fine');
check(has({ arrangement: 'MULTI_OFFICE', extraOffices: Array.from({ length: 11 }, (_, i) => `o${i}`) }, 'at most 10'), 'at most 10 extra offices');
check(has({ arrangement: 'HYBRID' }, 'weekdays worked from home'), 'hybrid needs weekdays from home');
check(has({ arrangement: 'HYBRID', remoteDays: [1, 2, 3, 4, 5, 6, 7] }, 'not hybrid'), 'every day from home is not hybrid');
check(has({ arrangement: 'HYBRID', remoteDays: [0] }, 'weekdays worked from home'), 'a weekday outside 1 to 7 is refused');
check(problems({ arrangement: 'HYBRID', remoteDays: [3, 5] }).length === 0, 'hybrid Wednesday and Friday: fine');
check(has({ remoteDays: [2] }, 'Only hybrid has weekdays'), 'only hybrid has weekdays from home');
check(has({ fieldPunchOutAllowed: true }, 'Only field staff'), 'only field staff may punch out in the field');
check(problems({ arrangement: 'FIELD', primaryOffice: null, fieldPunchOutAllowed: true }).length === 0, 'field without a home office, with field Punch Out: fine');
check(has({ effectiveFrom: '2026-12-06' }, 'past days cannot be changed'), 'yesterday is refused');
check(problems({ effectiveFrom: '2027-12-08' }).length === 0, 'a year ahead (366 days) is allowed');
check(has({ effectiveFrom: '2027-12-09' }, 'up to a year ahead'), 'more than a year ahead is refused');
check(has({ effectiveFrom: 'next week' }, 'Choose a start date'), 'a start date must be a date');
check(has({ reason: ' no ' }, 'Give a reason'), 'a reason of fewer than 5 characters is refused');
check(has({ reason: 'x'.repeat(501) }, 'Give a reason'), 'a reason over 500 characters is refused');

// switching arrangement in the form never sends stale choices
const c1 = cleanDraft({ ...base, arrangement: 'REMOTE', extraOffices: ['pune'], remoteDays: [2], fieldPunchOutAllowed: true });
check(c1.primaryOffice === null && c1.extraOffices.length === 0 && c1.remoteDays.length === 0 && !c1.fieldPunchOutAllowed,
  'work from home sends no office, extra office, weekday or field permission', c1);
const c2 = cleanDraft({ ...base, arrangement: 'HYBRID', extraOffices: ['ulwe', 'pune', 'pune'], remoteDays: [5, 3, 5], fieldPunchOutAllowed: true });
check(JSON.stringify(c2.extraOffices) === '["pune"]' && JSON.stringify(c2.remoteDays) === '[3,5]' && !c2.fieldPunchOutAllowed,
  'hybrid: the main office is dropped from the extras, weekdays sorted once, no field permission', c2);
const c3 = cleanDraft({ ...base, arrangement: 'OFFICE', extraOffices: ['pune'], remoteDays: [1] });
check(c3.extraOffices.length === 0 && c3.remoteDays.length === 0 && arrangementProblems(c3, today).length === 0,
  'one office after hybrid choices: the leftovers are not sent, so the draft is valid');

check(daysText([5, 3]) === 'Wednesday and Friday', 'weekdays in words');
check(daysText([1, 2, 5]) === 'Monday, Tuesday and Friday', 'three weekdays in words');
check(daysText([6]) === 'Saturday', 'one weekday in words');

console.log(`=== ${passed} WORK ARRANGEMENT RULE CHECKS PASSED ===`);
