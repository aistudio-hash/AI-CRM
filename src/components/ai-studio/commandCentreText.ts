import type { AiStudioAttentionItem, AiStudioAttentionKind, AiStudioCommandCentre, AiStudioPersonView } from '../../../shared/contracts';
import { AI_STUDIO_BLOCKER_CATEGORY_LABELS, AI_STUDIO_DEV_STAGE_LABELS } from '../../../shared/validation';

/** Phase 9a (20270415002600, plan §24, D8): the words of the command centre, kept apart so the unit test reads them without a browser. */

export const ATTENTION_LABELS: Record<AiStudioAttentionKind, string> = {
  OVERDUE_HIGH: 'Overdue High and Urgent tasks',
  BLOCKED: 'Blocked for more than 2 working days',
  REVIEW_WAITING: 'Reviews and completions waiting more than a working day',
  QA_WAITING: 'In Testing for more than a working day',
  RELEASE_APPROVAL: 'Production releases waiting for approval',
  REPORT_RETURNED: 'Daily reports returned and not sent again',
  OVER_CAPACITY: 'Over capacity in the next two weeks'
};

/** the stages shown on the strip, in order (Done and Cancelled are not open work) */
export const OPEN_STAGES = ['BACKLOG', 'ASSIGNED', 'PLANNING', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'READY_FOR_RELEASE', 'DEPLOYED'] as const;

export const stageCounts = (c: { tasks: { byStage: Partial<Record<string, number>> } }): { stage: string; label: string; count: number }[] =>
  OPEN_STAGES.map(s => ({ stage: s, label: AI_STUDIO_DEV_STAGE_LABELS[s] ?? s, count: c.tasks.byStage[s] ?? 0 }));

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** D8: the ticket figures as words; never a title or a reference */
export const ticketFacts = (t: AiStudioCommandCentre['tickets']): { key: string; label: string; value: number; alert: boolean }[] => [
  { key: 'open', label: 'Open', value: t.open, alert: false },
  { key: 'urgent', label: 'Urgent', value: t.urgent, alert: t.urgent > 0 },
  { key: 'untriaged', label: 'Not triaged', value: t.untriaged, alert: t.untriaged > 0 },
  { key: 'pastReplyTarget', label: 'Past the reply target', value: t.pastReplyTarget, alert: t.pastReplyTarget > 0 },
  { key: 'escalated', label: 'Escalated', value: t.escalated, alert: t.escalated > 0 }
];

export const approvalFacts = (a: AiStudioCommandCentre['approvals']): { key: string; label: string; value: number }[] => [
  { key: 'codeReviews', label: 'Code reviews', value: a.codeReviews },
  { key: 'completions', label: 'Completion approvals', value: a.completions },
  { key: 'productionReleases', label: 'Production releases', value: a.productionReleases },
  { key: 'reportsAwaitingFinal', label: 'Daily reports for your final approval', value: a.reportsAwaitingFinal }
];

/** "8 of 11 due this week done" */
export const weekLine = (w: AiStudioCommandCentre['week']): string =>
  w.due === 0 ? 'Nothing due this week' : `${w.dueDone} of ${w.due} due this week done`;

/** the trend's bar heights in percent of the busiest week (a week with nothing is 0) */
export const trendHeights = (trend: { done: number }[]): number[] => {
  const max = Math.max(0, ...trend.map(t => t.done));
  return trend.map(t => (max === 0 ? 0 : Math.round((100 * t.done) / max)));
};

/** "5 completed in the week of 30 Nov" for the screen reader */
export const trendText = (trend: { weekStart: string; done: number }[], fmt: (iso: string) => string): string =>
  trend.map(t => `${plural(t.done, 'task')} completed in the week of ${fmt(t.weekStart)}`).join('; ');

/** how long ago, in whole days (0: today) */
const daysSince = (iso: string, now: Date): number => Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86400000));
const sinceText = (iso: string, now: Date) => {
  const d = daysSince(iso, now);
  return d === 0 ? 'since today' : `for ${plural(d, 'day')}`;
};

/** the headline of an attention item (what it is) */
export const attentionTitle = (i: AiStudioAttentionItem): string => {
  switch (i.kind) {
    case 'RELEASE_APPROVAL': return `${i.project} ${i.version}`;
    case 'REPORT_RETURNED': return `Daily report of ${i.author ?? 'someone'}`;
    case 'OVER_CAPACITY': return i.name;
    default: return i.taskKey ? `${i.taskKey} · ${i.title}` : i.title;
  }
};

/** the line under it (why it is here) */
export const attentionDetail = (i: AiStudioAttentionItem, fmt: (iso: string) => string, now: Date = new Date()): string => {
  const who = (x: { project: string | null; assignee: string | null }) =>
    [x.assignee ?? 'No assignee', x.project].filter(Boolean).join(' · ');
  switch (i.kind) {
    case 'OVERDUE_HIGH':
      return `${i.priority === 'URGENT' ? 'Urgent' : 'High'}, overdue by ${plural(i.overdueDays, 'day')} · ${who(i)}`;
    case 'BLOCKED':
      return `Blocked ${sinceText(i.since, now)}: ${AI_STUDIO_BLOCKER_CATEGORY_LABELS[i.category as keyof typeof AI_STUDIO_BLOCKER_CATEGORY_LABELS] ?? i.category}`
        + `${i.blockers > 1 ? ` and ${plural(i.blockers - 1, 'other')}` : ''} · ${who(i)}`;
    case 'REVIEW_WAITING':
      return `${i.reviewKind === 'CODE' ? `Code review round ${i.round}` : 'Completion approval'} waiting ${sinceText(i.since, now)} · ${who(i)}`;
    case 'QA_WAITING':
      return `In Testing ${sinceText(i.since, now)} · ${who(i)}`;
    case 'RELEASE_APPROVAL':
      return `Waiting for approval${i.plannedDate ? `, planned for ${fmt(i.plannedDate)}` : ''}${i.responsible ? ` · ${i.responsible}` : ''}`;
    case 'REPORT_RETURNED':
      return `${fmt(i.reportDate)} · returned by ${i.status === 'RETURNED_BY_DH' ? 'the final approver' : 'the Team Lead'}`;
    case 'OVER_CAPACITY':
      return `${i.effortHours} h of estimated work due by ${fmt(i.to)}, ${i.capacityHours} h available`
        + `${i.leaveDays > 0 ? ` (${i.leaveDays} ${i.leaveDays === 1 ? 'day' : 'days'} of leave)` : ''}`;
  }
};

/** where an item opens: a task, a project's releases (a release), a report; a person opens nothing (the figures are the item) */
export const attentionTarget = (i: AiStudioAttentionItem): { kind: 'task' | 'releases' | 'report'; id: string } | null => {
  switch (i.entity) {
    case 'task': return { kind: 'task', id: i.id };
    case 'release': return { kind: 'releases', id: i.projectId };
    case 'report': return { kind: 'report', id: i.id };
    default: return null;
  }
};

/** the total of the attention lists ("Nothing needs your attention" when 0) */
export const attentionTotal = (c: Pick<AiStudioCommandCentre, 'attention'>): number => c.attention.reduce((n, a) => n + a.count, 0);

// ---- Phase 9b (20270415002700): the project and person views ----

/** the open stages that have tasks ("In development 2 · Code review 1"), or "No open task" */
export const stageLine = (byStage: Partial<Record<string, number>>): string => {
  const parts = OPEN_STAGES.filter(s => (byStage[s] ?? 0) > 0).map(s => `${AI_STUDIO_DEV_STAGE_LABELS[s] ?? s} ${byStage[s]}`);
  return parts.length ? parts.join(' · ') : 'No open task';
};

const LOAD_WORDS: Record<string, string> = {
  NONE: 'Nothing dated in the next two weeks', UNKNOWN: 'Too few estimates to judge', OVER: 'Over capacity', MAYBE_OVER: 'Possibly over capacity', OK: 'Within capacity'
};
/** "Over capacity: 46 h of estimated work, 28 h available" */
export const capacityLine = (c: AiStudioPersonView['capacity']): string => {
  const words = LOAD_WORDS[c.load] ?? c.load;
  return c.load === 'NONE' ? words : `${words}: ${c.effortHours} h of estimated work due, ${c.capacityHours} h available`;
};

/** "2 submitted · 1 approved · 1 returned · 0 waiting" */
export const reportsLine = (d: AiStudioPersonView['last30Days']['dailyReports']): string =>
  `${d.submitted} submitted · ${d.approved} approved · ${d.returned} returned · ${d.pending} waiting`;

export const ROLE_WORDS: Record<string, string> = { TEAM_HEAD: 'Team Lead', TEAM_MEMBER: 'Team Member', DEPARTMENT_HEAD: 'Department Head', SUPER_ADMIN: 'Managing Director' };
