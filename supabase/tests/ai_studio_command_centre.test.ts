// AI Studio Phase 9a (20270415002600, plan §24, D8), without a database: the attention list a reader asks for (the same checks as the
// server) and the words of the command centre. What is counted and listed, and who may read it, is the database's
// (ai_studio_command_centre_test.sql).
import { aiStudioAttentionQuerySchema } from '../../shared/validation.js';
import { AI_STUDIO_ATTENTION_KINDS, type AiStudioAttentionItem, type AiStudioCommandCentre } from '../../shared/contracts.js';
import {
  approvalFacts, attentionDetail, attentionTarget, attentionTitle, attentionTotal, ATTENTION_LABELS, stageCounts, ticketFacts, trendHeights, trendText, weekLine,
  capacityLine, reportsLine, stageLine
} from '../../src/components/ai-studio/commandCentreText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

const q = (v: unknown) => aiStudioAttentionQuerySchema.safeParse(v);
const ok = q({ kind: 'BLOCKED' });
check(ok.success && ok.data.offset === 0 && ok.data.limit === 20, 'a list from the start, 20 at a time by default');
const page = q({ kind: 'OVERDUE_HIGH', offset: '40', limit: '50' });
check(page.success && page.data.offset === 40 && page.data.limit === 50, 'the position and the size from the query string');
check(!q({ kind: 'TICKETS' }).success && !q({}).success, 'one of the seven lists only (no ticket list, D8)');
check(!q({ kind: 'BLOCKED', offset: -1 }).success && !q({ kind: 'BLOCKED', limit: 0 }).success && !q({ kind: 'BLOCKED', limit: 51 }).success
  && !q({ kind: 'BLOCKED', offset: 10001 }).success, '1 to 50 items from position 0 to 10000');
check(!q({ kind: 'BLOCKED', department: 'x' }).success, 'nothing else is sent');
check(AI_STUDIO_ATTENTION_KINDS.every(k => ATTENTION_LABELS[k].length > 0) && AI_STUDIO_ATTENTION_KINDS.length === 7, 'every list has its words');

const cc: AiStudioCommandCentre = {
  today: '2026-12-06', weekStart: '2026-11-30',
  projects: { active: 3, onHold: 1 },
  tasks: { open: 12, byStage: { IN_DEVELOPMENT: 5, CODE_REVIEW: 2, TESTING: 1 }, overdue: 2, onHold: 1, unassigned: 1, blocked: 1 },
  tickets: { open: 9, urgent: 1, untriaged: 0, pastReplyTarget: 2, escalated: 0 },
  approvals: { codeReviews: 2, completions: 1, productionReleases: 1, reportsAwaitingFinal: 4 },
  week: { done: 6, due: 8, dueDone: 5, milestonesDue: 2, milestonesDone: 1,
          trend: [0, 2, 4, 1, 0, 6].map((done, i) => ({ weekStart: `2026-10-${String(26 + i).padStart(2, '0')}`, done })) },
  attention: AI_STUDIO_ATTENTION_KINDS.map((kind, i) => ({ kind, count: i === 0 ? 2 : i === 4 ? 1 : 0 }))
};
const stages = stageCounts(cc);
check(stages.length === 8 && stages[0].stage === 'BACKLOG' && stages.find(s => s.stage === 'IN_DEVELOPMENT')?.count === 5
  && stages.find(s => s.stage === 'BACKLOG')?.count === 0 && !stages.some(s => s.stage === 'DONE' || s.stage === 'CANCELLED'), 'the open stages in order, 0 for a stage with none');
const t = ticketFacts(cc.tickets);
check(t.map(x => x.value).join(',') === '9,1,0,2,0' && t.filter(x => x.alert).map(x => x.key).join(',') === 'urgent,pastReplyTarget', 'tickets as numbers; the ones to worry about marked');
check(approvalFacts(cc.approvals).map(a => a.value).join(',') === '2,1,1,4', 'what waits for a decision');
check(weekLine(cc.week) === '5 of 8 due this week done' && weekLine({ ...cc.week, due: 0 }) === 'Nothing due this week', 'this week in words');
check(trendHeights(cc.week.trend).join(',') === '0,33,67,17,0,100' && trendHeights([{ done: 0 }, { done: 0 }]).join(',') === '0,0', 'the trend bars against the busiest week');
check(trendText(cc.week.trend.slice(4), d => d) === '0 tasks completed in the week of 2026-10-30; 6 tasks completed in the week of 2026-10-31', 'the trend for a screen reader');
check(attentionTotal(cc) === 3 && attentionTotal({ attention: [] }) === 0, 'the total of the lists');

const now = new Date('2026-12-06T10:00:00Z');
const fmt = (d: string) => d.slice(0, 10);
const task = { entity: 'task' as const, id: 't1', taskKey: 'CRM-0142', title: 'Fix login', priority: 'URGENT', devStage: 'IN_DEVELOPMENT', dueDate: '2026-12-04',
               project: 'CRM', assignee: 'Asha' };
const items: AiStudioAttentionItem[] = [
  { ...task, kind: 'OVERDUE_HIGH', overdueDays: 2 },
  { ...task, kind: 'BLOCKED', since: '2026-12-01T10:00:00Z', category: 'ACCESS', blockers: 2 },
  { ...task, kind: 'REVIEW_WAITING', since: '2026-12-04T10:00:00Z', reviewKind: 'CODE', round: 2 },
  { ...task, kind: 'REVIEW_WAITING', since: '2026-12-06T09:00:00Z', reviewKind: 'COMPLETION', round: 1, assignee: null },
  { ...task, kind: 'QA_WAITING', since: '2026-12-05T08:00:00Z' },
  { kind: 'RELEASE_APPROVAL', entity: 'release', id: 'r1', projectId: 'p1', project: 'CRM', version: '2.4', environment: 'PRODUCTION', plannedDate: '2026-12-10',
    since: '2026-12-01T00:00:00Z', responsible: 'Ravi' },
  { kind: 'REPORT_RETURNED', entity: 'report', id: 'd1', reportDate: '2026-12-03', status: 'RETURNED_BY_TL', since: '2026-12-04T00:00:00Z', author: 'Mohan' },
  { kind: 'OVER_CAPACITY', entity: 'person', id: 'u1', name: 'Asha', role: 'TEAM_MEMBER', from: '2026-12-06', to: '2026-12-19', effortHours: 46, capacityHours: 28,
    dueInWindow: 5, leaveDays: 1 }
];
const lines = items.map(i => `${attentionTitle(i)} | ${attentionDetail(i, fmt, now)}`);
check(lines[0] === 'CRM-0142 · Fix login | Urgent, overdue by 2 days · Asha · CRM', 'an overdue task: how late, whose, which project', lines[0]);
check(lines[1] === 'CRM-0142 · Fix login | Blocked for 5 days: Access and 1 other · Asha · CRM',
  'a blocked task: for how long and why', lines[1]);
check(lines[2].endsWith('Code review round 2 waiting for 2 days · Asha · CRM'), 'a code review waiting', lines[2]);
check(lines[3].endsWith('Completion approval waiting since today · No assignee · CRM'), 'a completion approval waiting', lines[3]);
check(lines[4].endsWith('In Testing for 1 day · Asha · CRM'), 'in Testing', lines[4]);
check(lines[5] === 'CRM 2.4 | Waiting for approval, planned for 2026-12-10 · Ravi', 'a Production release', lines[5]);
check(lines[6] === 'Daily report of Mohan | 2026-12-03 · returned by the Team Lead', 'a returned report', lines[6]);
check(lines[7] === 'Asha | 46 h of estimated work due by 2026-12-19, 28 h available (1 day of leave)', 'a person over capacity', lines[7]);
check(!lines.some(l => /BUG-|ticket/i.test(l)), 'no ticket in any item (D8)');
check(JSON.stringify(items.map(attentionTarget)) === JSON.stringify([
  { kind: 'task', id: 't1' }, { kind: 'task', id: 't1' }, { kind: 'task', id: 't1' }, { kind: 'task', id: 't1' }, { kind: 'task', id: 't1' },
  { kind: 'releases', id: 'p1' }, { kind: 'report', id: 'd1' }, null]), 'a task, a release (its project), a report open their record; a person opens nothing');

// Phase 9b (20270415002700): the project and person views
check(stageLine({ CODE_REVIEW: 3, IN_DEVELOPMENT: 6, DONE: 4 }) === 'In development 6 · Code review 3' && stageLine({}) === 'No open task', 'the open stages in order, Done left out');
const cap = { open: 3, effortHours: 46, capacityHours: 28, dueInWindow: 5, leaveDays: 0, load: 'OVER', workingDays: 4 };
check(capacityLine(cap) === 'Over capacity: 46 h of estimated work due, 28 h available' && capacityLine({ ...cap, load: 'NONE' }) === 'Nothing dated in the next two weeks'
  && capacityLine({ ...cap, load: 'UNKNOWN' }).startsWith('Too few estimates to judge'), 'capacity in words');
check(reportsLine({ submitted: 20, approved: 18, returned: 1, pending: 1 }) === '20 submitted · 18 approved · 1 returned · 1 waiting', 'daily reports in words');

console.log(`=== ${passed} AI STUDIO COMMAND CENTRE CHECKS PASSED ===`);
