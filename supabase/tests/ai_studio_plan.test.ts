// AI Studio Phase 4a, without a database: the words of the plan screens and the schemas of milestones, sprints and a task's plan (the
// database checks the same rules again, supabase/tests/ai_studio_milestones_sprints_test.sql).
import {
  aiStudioMilestoneSchema, aiStudioMilestoneStatusSchema, aiStudioSprintCloseSchema, aiStudioSprintSchema, aiStudioTaskPlanSchema
} from '../../shared/validation.js';
import {
  capacityText, daysBetween, estimateNote, nextSprintDates, planChange, planCounts, planProgress, sprintSummaryText, sprintTimeText
} from '../../src/components/ai-studio/planText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const id = '11111111-1111-4111-8111-111111111111';
const stats = (over: Record<string, unknown> = {}) => ({
  total: 5, done: 3, cancelled: 0, overdue: 0, blocked: 0, hidden: 0, progress: 64, estimatedShare: 80, hoursProgress: 70, estimateHours: 20, doneHours: 12, items: [], ...over
});

// ---- the words
check(planProgress(stats()).value === 70 && planProgress(stats()).basis === 'hours', 'progress by estimated hours when the database gives it');
check(planProgress(stats({ hoursProgress: null })).value === 64 && planProgress(stats({ hoursProgress: null })).basis === 'tasks', 'otherwise by the tasks');
check(planCounts(stats()) === '3 of 5 tasks done', 'tasks done');
check(planCounts(stats({ total: 1, done: 0, cancelled: 1, overdue: 1, blocked: 1, hidden: 2 })) === '0 of 1 task done · 1 cancelled · 1 overdue · 1 blocked · 2 you cannot open',
  'cancelled, overdue, blocked and the tasks the reader cannot open are counted, never named');
check(planCounts(stats({ total: 0, done: 0 })) === 'No task yet', 'an empty milestone or sprint says so');
check(estimateNote(stats()) === 'By estimated hours (12 h of 20 h done).', 'the note says it is by hours');
check(estimateNote(stats({ hoursProgress: null, estimatedShare: 40 })).includes('only 40% of the tasks have an estimate'), 'or why it is not');
check(estimateNote(stats({ total: 0, estimatedShare: null })) === '', 'no note without tasks');
check(capacityText(12, 40).text === '12 h committed of 40 h capacity' && !capacityText(12, 40).over, 'committed hours against the capacity');
check(capacityText(42.5, 40).over && capacityText(42.5, 40).text.startsWith('42.5 h'), 'more than the capacity is flagged');
check(capacityText(8, null).text === '8 h estimated', 'no capacity set');
check(sprintTimeText({ status: 'ACTIVE', daysLeft: 3, pastEnd: false }) === '3 days left' && sprintTimeText({ status: 'ACTIVE', daysLeft: 1, pastEnd: false }) === '1 day left',
  'a running sprint counts its days');
check(sprintTimeText({ status: 'ACTIVE', daysLeft: 0, pastEnd: false }) === 'Ends today' && sprintTimeText({ status: 'ACTIVE', daysLeft: 0, pastEnd: true }).startsWith('Past its end date'),
  'its last day, and past its end');
check(sprintTimeText({ status: 'PLANNED', daysLeft: null, pastEnd: false }) === '', 'nothing for a planned or closed sprint');
check(sprintSummaryText({ total: 3, done: 1, cancelled: 1, carried: 2, carriedIn: 0, blocked: 1, committedHours: 12, doneHours: 6, capacityHours: 40, progress: 50,
  movedTo: { id, name: 'Sprint 2' }, closedOn: '2026-12-06' }) === '1 of 3 tasks done · 1 cancelled · 2 carried over to Sprint 2 · 1 blocked at the close · 6 h of 12 h estimated done · capacity 40 h',
  "a closed sprint's frozen numbers");
check(sprintSummaryText({ total: 2, done: 2, cancelled: 0, carried: 0, carriedIn: 0, blocked: 0, committedHours: 0, doneHours: 0, capacityHours: null, progress: 100, movedTo: null, closedOn: '2026-12-06' })
  === '2 of 2 tasks done · 0 h of 0 h estimated done', 'without carried tasks or a capacity');
check(daysBetween('2026-12-01', '2026-12-14') === 13 && daysBetween('2026-12-01', 'x') === null, 'days between two dates');
check(JSON.stringify(nextSprintDates([], '2026-12-06')) === JSON.stringify({ startDate: '2026-12-06', endDate: '2026-12-19' }), 'the first sprint starts today, for two weeks');
check(nextSprintDates([{ endDate: '2026-12-19', status: 'ACTIVE' }, { endDate: '2026-11-01', status: 'CLOSED' }], '2026-12-06').startDate === '2026-12-20',
  'the next one the day after the last open sprint ends');
check(planChange({ milestone: { from: null, to: 'Design done' } }) === 'Milestone · Design done', 'history: into a milestone');
check(planChange({ milestone: { from: 'Design done', to: null }, sprint: { from: null, to: 'Sprint 1' } }) === 'Out of the milestone Design done · Sprint · Sprint 1', 'both in one change');
check(planChange({ sprint: { from: 'Sprint 1', to: 'Sprint 2', carried: true } }) === 'Carried over from Sprint 1 to Sprint 2', 'carried over at a close');
check(planChange({ sprint: { from: 'Sprint 2', to: null, carried: true } }) === 'Carried out of Sprint 2 (in no sprint)', 'carried out of any sprint');
check(planChange({ parent: { to: 'X' } }) === null && planChange(null) === null, 'other changes are not a plan line');

// ---- the schemas
check(aiStudioMilestoneSchema.safeParse({ title: 'Design done', targetDate: '2026-12-20', responsibleId: id, position: 1 }).success, 'a milestone');
check(!aiStudioMilestoneSchema.safeParse({ title: '  ' }).success && !aiStudioMilestoneSchema.safeParse({ title: 'x'.repeat(201) }).success, 'a title of 1 to 200 characters');
check(!aiStudioMilestoneSchema.safeParse({ title: 'A', targetDate: '20/12/2026' }).success, 'the target date as YYYY-MM-DD');
check(!aiStudioMilestoneSchema.safeParse({ title: 'A', projectId: id }).success, 'the project comes from the address, not the body');
check(aiStudioMilestoneStatusSchema.safeParse({ status: 'DONE', version: 3, reason: null }).success, 'a status change carries the version');
check(!aiStudioMilestoneStatusSchema.safeParse({ status: 'DONE' }).success && !aiStudioMilestoneStatusSchema.safeParse({ status: 'FINISHED', version: 1 }).success,
  'without a version or with an unknown status it is refused');
const sprint = (over: Record<string, unknown> = {}) => ({ name: 'Sprint 1', startDate: '2026-12-07', endDate: '2026-12-20', capacityHours: 40, ...over });
check(aiStudioSprintSchema.safeParse(sprint()).success, 'a two-week sprint');
check(aiStudioSprintSchema.safeParse(sprint({ endDate: '2027-01-31' })).success, 'eight weeks is the most');
check(aiStudioSprintSchema.safeParse(sprint({ endDate: '2027-02-01' })).error?.issues[0]?.message === 'A sprint lasts at most 8 weeks.', 'a day more is refused');
check(aiStudioSprintSchema.safeParse(sprint({ endDate: '2026-12-06' })).error?.issues[0]?.message === 'The sprint ends on or after its start.', 'it ends on or after its start');
check(!aiStudioSprintSchema.safeParse(sprint({ startDate: '2026-02-30' })).success, 'a date that does not exist is refused');
check(!aiStudioSprintSchema.safeParse(sprint({ capacityHours: -1 })).success && aiStudioSprintSchema.safeParse(sprint({ capacityHours: null })).success, 'the capacity is optional and not negative');
check(aiStudioSprintCloseSchema.safeParse({ version: 2, nextSprintId: null }).success && aiStudioSprintCloseSchema.safeParse({ version: 2, nextSprintId: id, retroNotes: 'ok' }).success,
  'closing moves the open tasks to a sprint or to none');
check(!aiStudioSprintCloseSchema.safeParse({ version: 2 }).success, 'closing says where the open tasks go');
check(aiStudioTaskPlanSchema.safeParse({ sprintId: id }).success && aiStudioTaskPlanSchema.safeParse({ milestoneId: null }).success, "a task's plan: one key or both");
check(!aiStudioTaskPlanSchema.safeParse({}).success && !aiStudioTaskPlanSchema.safeParse({ sprintId: 'nope' }).success, 'nothing to change, or a malformed id, is refused');

console.log(`=== AI STUDIO PLAN UNIT CHECKS PASSED (${passed}) ===`);
