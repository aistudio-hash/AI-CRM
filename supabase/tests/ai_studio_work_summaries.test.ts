// AI Studio Phase 7d, without a database: the summaries a reader is offered, the period checks said before asking, and the words for the
// reports (who may read whose summary is the database's: supabase/tests/ai_studio_work_summaries_test.sql).
import { summaryChoices, summaryPeriodError, summaryReportsText } from '../../src/components/ai-studio/workSummaryText.js';
import type { AiStudioPerson, AiStudioProject } from '../../shared/contracts.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

const person = (id: string, fullName: string, role: string, status = 'ACTIVE') => ({ id, fullName, role, status }) as unknown as AiStudioPerson;
const project = (id: string, name: string, mine: boolean) => ({ id, name, mine }) as unknown as AiStudioProject;
const people = [person('l1', 'Zoya Lead', 'TEAM_HEAD'), person('m2', 'Ravi', 'TEAM_MEMBER'), person('m1', 'Asha', 'TEAM_MEMBER'), person('m3', 'Gone', 'TEAM_MEMBER', 'DISABLED')];
const projects = [project('p2', 'Web', true), project('p1', 'App', false)];

const member = summaryChoices('MEMBER', people, projects);
check(member.length === 1 && member[0].scope === 'PERSON' && member[0].id === null, 'a Team Member: their own summary only', member);
const lead = summaryChoices('LEAD', people, projects);
check(lead.map(c => c.key).join(',') === 'PERSON:,TEAM:,PERSON:m1,PERSON:m2,PROJECT:p2', 'a Team Lead: themselves, their team, their members by name, their own projects', lead);
const head = summaryChoices('HEAD', people, projects);
check(head.filter(c => c.scope === 'TEAM').map(c => c.label).join() === "Zoya Lead's team"
  && head.filter(c => c.scope === 'PERSON').map(c => c.id).join() === 'm1,m2,l1'
  && head.filter(c => c.scope === 'PROJECT').map(c => c.id).join() === 'p1,p2', 'the Department Head: every team, active person and project, by name', head);
check(summaryChoices('ADMIN', [], []).map(c => c.key).join() === 'PERSON:', 'nothing loaded yet: their own');

check(summaryPeriodError('2026-11-01', '2026-11-30', '2026-12-06') === null, 'a month is fine');
check(summaryPeriodError('2026-12-02', '2026-12-01', '2026-12-06') === 'The period must start on or before its end.', 'the start after the end');
check(summaryPeriodError('2026-12-01', '2026-12-07', '2026-12-06') === 'The period cannot end in the future.', 'an end in the future');
check(summaryPeriodError('2026-09-04', '2026-12-05', '2026-12-06') === null && summaryPeriodError('2026-09-03', '2026-12-05', '2026-12-06') === 'A summary covers at most 93 days.',
  '93 days, and not one more (as the database)');
check(summaryPeriodError('', '2026-12-05', '2026-12-06') === 'Choose the period.', 'an empty date');

check(summaryReportsText(null) === '-', 'a project: no reports');
check(summaryReportsText({ submitted: 0, approved: 0, waiting: 0, returned: 0, rejected: 0, days: 0 }) === 'none submitted', 'none submitted');
check(summaryReportsText({ submitted: 1, approved: 1, waiting: 0, returned: 0, rejected: 0, days: 1 }) === '1 of 1 report approved', 'one approved');
check(summaryReportsText({ submitted: 5, approved: 2, waiting: 1, returned: 1, rejected: 1, days: 5 }) === '2 of 5 reports approved, 1 waiting, 1 returned, 1 rejected', 'the rest named');

console.log(`=== AI STUDIO WORK SUMMARIES TESTS PASSED (${passed}) ===`);
