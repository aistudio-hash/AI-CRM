import type { AiStudioBoard, AiStudioBoardCard, AiStudioBoardColumn, AiStudioBoardColumnKey, AiStudioDevStage, AiStudioNextStage } from '../../../shared/contracts';
import { AI_STUDIO_DEV_STAGE_LABELS } from '../../../shared/validation';

/** Phase 4b (20270414001000): the words and the rules of the board screen, kept apart so the unit test reads them without a browser. */

/** the column a stage is shown in (the database folds the same way); a cancelled task is on no column */
export const BOARD_COLUMN_OF: Record<AiStudioDevStage, AiStudioBoardColumnKey | null> = {
  BACKLOG: 'BACKLOG', ASSIGNED: 'ASSIGNED', PLANNING: 'IN_DEVELOPMENT', IN_DEVELOPMENT: 'IN_DEVELOPMENT', CODE_REVIEW: 'CODE_REVIEW',
  TESTING: 'TESTING', READY_FOR_RELEASE: 'RELEASE', DEPLOYED: 'RELEASE', DONE: 'DONE', CANCELLED: null
};
export const columnOf = (stage: AiStudioDevStage): AiStudioBoardColumnKey | null => BOARD_COLUMN_OF[stage] ?? null;

const stageName = (s: AiStudioDevStage) => AI_STUDIO_DEV_STAGE_LABELS[s] ?? s;

/** what a move is called on the card's menu (the same words as the task window) */
export const moveLabel = (o: AiStudioNextStage): string =>
  o.reopen ? 'Reopen' : o.back ? 'Send back to development' : o.stage === 'DONE' ? 'Complete' : `Move to ${stageName(o.stage)}`;

/**
 * The move a card dropped on a column makes, or null when the reader may not move it there (the card stays where it is). A column that
 * holds two stages (Planning and In development) takes the stage named like the column first.
 */
export const dropMove = (card: Pick<AiStudioBoardCard, 'nextStages'>, column: AiStudioBoardColumnKey): AiStudioNextStage | null => {
  const options = (card.nextStages ?? []).filter(o => columnOf(o.stage) === column);
  return options.find(o => o.stage === column) ?? options[0] ?? null;
};

/** why a drop did nothing */
export const dropRefusal = (card: Pick<AiStudioBoardCard, 'taskKey' | 'title' | 'nextStages'> & { devStage?: AiStudioBoardCard['devStage'] }, columnLabel: string,
                            columnKey?: string): string => {
  const name = card.taskKey ?? card.title;
  // 20270414001300: code review is entered by submitting the work and left by the review's decision, both in the task window
  if (columnKey === 'CODE_REVIEW' && card.devStage === 'IN_DEVELOPMENT') return `Open ${name} and submit the work for code review.`;
  if (card.devStage === 'CODE_REVIEW' && columnKey !== 'IN_DEVELOPMENT') return `${name} leaves code review when its review is decided. Open it to review.`;
  // 20270414001600: Testing is left through the QA decision; Done is the sign-off, both in the task window
  if (card.devStage === 'TESTING' && columnKey !== 'IN_DEVELOPMENT') return `${name} leaves testing with the QA decision. Open it to record it.`;
  if (columnKey === 'DONE' && card.devStage !== 'DONE') return `${name} is completed through its sign-off. Open it to ask for the completion or to sign it off.`;
  return card.nextStages.length ? `${name} cannot go to ${columnLabel} from here. Use "Move to" on the card.` : `You cannot move ${name} now.`;
};

export interface BoardFilterDraft { sprint: string; assignee: string; type: string; priority: string; blocked: boolean; overdue: boolean }
export const EMPTY_BOARD_FILTERS: BoardFilterDraft = { sprint: '', assignee: '', type: '', priority: '', blocked: false, overdue: false };

/** the number of filters set */
export const activeFilters = (f: BoardFilterDraft): number =>
  [f.sprint, f.assignee, f.type, f.priority].filter(Boolean).length + (f.blocked ? 1 : 0) + (f.overdue ? 1 : 0);

/** the query string of GET /ai-studio/projects/:id/board ("" for none): only what is set, the column limits as "TESTING:100" */
export const boardQuery = (f: BoardFilterDraft, limits: Partial<Record<AiStudioBoardColumnKey, number>> = {}): string => {
  const q = new URLSearchParams();
  if (f.sprint) q.set('sprint', f.sprint);
  if (f.assignee) q.set('assignee', f.assignee);
  if (f.type) q.set('type', f.type);
  if (f.priority) q.set('priority', f.priority);
  if (f.blocked) q.set('blocked', 'true');
  if (f.overdue) q.set('overdue', 'true');
  const l = Object.entries(limits).filter(([, n]) => typeof n === 'number').map(([k, n]) => `${k}:${n}`).join(',');
  if (l) q.set('limits', l);
  return q.toString();
};

/** "Show more" asks for 50 more cards, at most 500 */
export const nextLimit = (c: Pick<AiStudioBoardColumn, 'limit'>): number => Math.min(500, c.limit + 50);
/** the cards of a column not shown yet */
export const moreCount = (c: Pick<AiStudioBoardColumn, 'count' | 'cards'>): number => Math.max(0, c.count - c.cards.length);

const hours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

/** the small facts under a card's title, most urgent first */
export const cardFacts = (c: AiStudioBoardCard, fmt: (iso: string) => string): string[] => {
  const out: string[] = [];
  if (c.blocked) out.push('Blocked');
  if (c.overdue) out.push('Overdue');
  if (c.onHold) out.push('On hold');
  if (c.dueDate) out.push(`Due ${fmt(c.dueDate)}`);
  if (c.reopenCount) out.push(`Reopened ${c.reopenCount}×`);
  if (c.sprintName) out.push(c.sprintName);
  if (c.estimateHours != null) out.push(hours(c.estimateHours));
  return out;
};

/** "12 tasks on the board · 2 you cannot open" */
export const boardSummary = (b: Pick<AiStudioBoard, 'columns' | 'hidden'>): string => {
  const n = b.columns.reduce((s, c) => s + c.count, 0);
  const parts = [n === 0 ? 'No task on the board' : `${n} task${n === 1 ? '' : 's'} on the board`];
  if (b.hidden) parts.push(`${b.hidden} you cannot open`);
  return parts.join(' · ');
};

/** an answer the screen can draw (anything else: the board is treated as not switched on) */
export const isBoard = (x: unknown): x is AiStudioBoard =>
  !!x && typeof x === 'object' && Array.isArray((x as AiStudioBoard).columns) && Array.isArray((x as AiStudioBoard).people) && Array.isArray((x as AiStudioBoard).sprints);
