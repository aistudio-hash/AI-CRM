// AI Studio Phase 4c, without a database: the words of the workload card and the schemas of its window and setting (the database computes
// every number and checks the window again, supabase/tests/ai_studio_workload_test.sql).
import type { AiStudioCapacity, AiStudioCapacityPerson } from '../../shared/contracts.js';
import { aiStudioWorkloadQuerySchema, aiStudioWorkloadSettingsSchema } from '../../shared/validation.js';
import {
  LOAD_LABEL, WORKLOAD_WINDOWS, capacityText, effortText, indiaToday, isCapacity, loadReason, openFacts, workloadSummary, workloadWindow
} from '../../src/components/ai-studio/workloadText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const person = (over: Partial<AiStudioCapacityPerson> = {}): AiStudioCapacityPerson => ({
  id: '11111111-1111-4111-8111-111111111111', name: 'Asha', role: 'TEAM_MEMBER', self: false, team: "Ravi's team",
  open: 3, stages: { ASSIGNED: 2, IN_DEVELOPMENT: 1 }, overdue: 0, onHold: 0, blocked: 0, undated: 0, remainingHours: 12,
  dueInWindow: 3, unestimated: 0, estimatedShare: 100, effortHours: 12, effortHighHours: 12, workingDays: 10, leaveDays: 0, capacityHours: 70,
  load: 'OK', nextDeadlines: [], ...over
});
const cap = (people: AiStudioCapacityPerson[]): AiStudioCapacity => ({ from: '2026-12-07', to: '2026-12-20', hoursPerDay: 7, canEditSettings: false, people });

// ---- the window
check(JSON.stringify(workloadWindow('2W', '2026-12-07')) === '{"from":"2026-12-07","to":"2026-12-20"}', 'two weeks: today and the 13 days after');
check(workloadWindow('8W', '2026-12-07').to === '2027-01-31', 'eight weeks cross the year');
check(workloadWindow('1W', '2027-02-25').to === '2027-03-03', 'a week across the end of February');
check(WORKLOAD_WINDOWS.every(w => w.days <= 62), 'every choice fits the database\'s 9 weeks');
check(indiaToday(new Date('2026-12-06T19:00:00Z')) === '2026-12-07', 'after 18:30 UTC it is already tomorrow in India');
check(indiaToday(new Date('2026-12-06T18:00:00Z')) === '2026-12-06', 'and before, still today');

// ---- the schemas
check(JSON.stringify(aiStudioWorkloadQuerySchema.parse({})) === '{}', 'no window: the database\'s default');
check(JSON.stringify(aiStudioWorkloadQuerySchema.parse({ from: '2026-12-07', to: '' })) === '{"from":"2026-12-07"}', 'an empty date is left out');
check(aiStudioWorkloadQuerySchema.safeParse({ from: '2026-12-07', to: '2027-02-07' }).success, 'a window of 62 days');
check(!aiStudioWorkloadQuerySchema.safeParse({ from: '2026-12-07', to: '2027-02-08' }).success, 'not 63');
check(!aiStudioWorkloadQuerySchema.safeParse({ from: '2026-12-07', to: '2026-12-06' }).success, 'it ends on or after its start');
check(!aiStudioWorkloadQuerySchema.safeParse({ from: '7/12/2026' }).success, 'a date is YYYY-MM-DD');
check(!aiStudioWorkloadQuerySchema.safeParse({ person: 'x' }).success, 'nothing else is taken (whom the caller sees is the database\'s)');
check(aiStudioWorkloadSettingsSchema.safeParse({ hoursPerDay: 7.5 }).success && aiStudioWorkloadSettingsSchema.safeParse({ hoursPerDay: 12 }).success, '7.5 and 12 hours');
check(!aiStudioWorkloadSettingsSchema.safeParse({ hoursPerDay: 0.5 }).success && !aiStudioWorkloadSettingsSchema.safeParse({ hoursPerDay: 12.5 }).success, 'not under 1 or over 12');
check(!aiStudioWorkloadSettingsSchema.safeParse({ hoursPerDay: 7.25 }).success, 'in half hours');
check(!aiStudioWorkloadSettingsSchema.safeParse({ hoursPerDay: '7' }).success, 'a number');

// ---- one person
check(LOAD_LABEL.OVER === 'Over capacity' && LOAD_LABEL.UNKNOWN === 'Not enough estimates', 'the load in words');
check(loadReason(person()) === '12 h of work is due, within the 70 h available.', 'it fits');
check(loadReason(person({ unestimated: 1, effortHighHours: 16 })) === '12 h to 16 h of work is due, within the 70 h available.', 'it fits as a range');
check(loadReason(person({ load: 'OVER', effortHours: 80 })) === '80 h of estimated work is due, more than the 70 h available.', 'over');
check(loadReason(person({ load: 'MAYBE_OVER', unestimated: 1, effortHours: 63, effortHighHours: 84 })).includes('could be 84 h'), 'may be over: the high end said');
check(loadReason(person({ load: 'UNKNOWN', estimatedShare: 60, dueInWindow: 5 })) === 'Only 60% of the 5 tasks due carry an estimate (70% are needed to judge the load).',
  'not judged without enough estimates');
check(loadReason(person({ load: 'NONE', dueInWindow: 0 })).startsWith('No open task'), 'nothing due');
check(effortText(person({ unestimated: 2, effortHighHours: 20.5 })) === '12 h to 20.5 h (2 tasks without an estimate)', 'the effort as a range, the unestimated counted');
check(effortText(person({ dueInWindow: 0 })) === 'Nothing due', 'nothing due');
check(capacityText(person({ leaveDays: 0.5, capacityHours: 66.5 }), 7) === '66.5 h: 10 working days left, half a day on leave, 7 h a day', 'the capacity with half a day of leave');
check(capacityText(person({ workingDays: 1, leaveDays: 2 }), 7.5).includes('1 working day left, 2 days on leave, 7.5 h a day'), 'one day, two days');
check(openFacts(person({ overdue: 1, blocked: 2, undated: 1 })).join(' · ') === '3 open tasks · 1 overdue · 2 blocked · 1 without a due date', 'the open work');
check(openFacts(person({ open: 1 }))[0] === '1 open task', 'one task');

// ---- the list
check(workloadSummary(cap([person(), person({ load: 'OVER' }), person({ load: 'UNKNOWN' })])) === '3 people: 1 over capacity, 1 without enough estimates.', 'the summary');
check(workloadSummary(cap([person()])) === '1 person: nobody is over capacity.', 'nobody over');
check(workloadSummary(cap([])) === 'Nobody to show.', 'nobody to show');
check(isCapacity(cap([])) && !isCapacity(null) && !isCapacity({ people: 'x', hoursPerDay: 7 }), 'an unexpected answer is not drawn');

console.log(`=== AI STUDIO WORKLOAD UNIT CHECKS PASSED (${passed}) ===`);
