// AI Studio Phase 4b, without a database: the words and rules of the board screen and the board's query schema (the database checks the
// same filters again and decides the moves, supabase/tests/ai_studio_board_test.sql).
import type { AiStudioBoardCard, AiStudioNextStage } from '../../shared/contracts.js';
import { aiStudioBoardQuerySchema } from '../../shared/validation.js';
import {
  BOARD_COLUMN_OF, EMPTY_BOARD_FILTERS, activeFilters, boardQuery, boardSummary, cardFacts, columnOf, dropMove, dropRefusal, isBoard, moreCount, moveLabel, nextLimit
} from '../../src/components/ai-studio/boardText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const id = '11111111-1111-4111-8111-111111111111';
const fmt = (iso: string) => `[${iso}]`;
const card = (over: Partial<AiStudioBoardCard> = {}): AiStudioBoardCard => ({
  id, taskKey: 'CRM-0001', title: 'Login screen', devStage: 'ASSIGNED', status: 'ASSIGNED', priority: 'MEDIUM', taskType: 'FEATURE', progress: 0,
  dueDate: null, estimateHours: null, version: 3, stageChangedAt: null, reopenCount: 0, assigneeId: id, assigneeName: 'Asha', sprintName: null,
  overdue: false, onHold: false, blocked: false, nextStages: [], ...over
});
const move = (stage: AiStudioNextStage['stage'], over: Partial<AiStudioNextStage> = {}): AiStudioNextStage => ({ stage, back: false, needsNote: false, ...over });

// ---- the columns
check(columnOf('PLANNING') === 'IN_DEVELOPMENT' && columnOf('IN_DEVELOPMENT') === 'IN_DEVELOPMENT', 'Planning is shown in "In development"');
check(columnOf('READY_FOR_RELEASE') === 'RELEASE' && columnOf('DEPLOYED') === 'RELEASE', 'Ready for release and Deployed in "Release"');
check(columnOf('CANCELLED') === null, 'a cancelled task is on no column');
check(Object.values(BOARD_COLUMN_OF).filter(Boolean).length === 9, 'every other stage has a column');

// ---- moves
check(moveLabel(move('PLANNING')) === 'Move to Planning' && moveLabel(move('DONE')) === 'Complete', 'a move is named as in the task window');
check(moveLabel(move('IN_DEVELOPMENT', { back: true, needsNote: true })) === 'Send back to development', 'sending back');
check(moveLabel(move('IN_DEVELOPMENT', { back: true, needsNote: true, reopen: true })) === 'Reopen', 'reopening');
const assigned = card({ nextStages: [move('PLANNING'), move('IN_DEVELOPMENT')] });
check(dropMove(assigned, 'IN_DEVELOPMENT')?.stage === 'IN_DEVELOPMENT', 'a drop on "In development" starts the work (not Planning)');
check(dropMove(card({ nextStages: [move('PLANNING')] }), 'IN_DEVELOPMENT')?.stage === 'PLANNING', 'or plans it when that is the only move there');
check(dropMove(assigned, 'TESTING') === null, 'a drop the reader may not make changes nothing');
check(dropMove(card({ devStage: 'TESTING', nextStages: [move('READY_FOR_RELEASE'), move('IN_DEVELOPMENT', { back: true, needsNote: true })] }), 'IN_DEVELOPMENT')?.needsNote === true,
  'sending back by a drop still asks for the reason');
check(dropMove(card({ nextStages: [] }), 'DONE') === null, 'a reader who may not move the card moves nothing');
check(dropRefusal(assigned, 'Testing') === 'CRM-0001 cannot go to Testing from here. Use "Move to" on the card.', 'the reason a drop did nothing');
check(dropRefusal(card({ taskKey: null }), 'Testing') === 'You cannot move Login screen now.', 'or that the reader may not move it');

// ---- filters and the query string
check(activeFilters(EMPTY_BOARD_FILTERS) === 0 && activeFilters({ ...EMPTY_BOARD_FILTERS, sprint: 'NONE', blocked: true }) === 2, 'the filters set are counted');
check(boardQuery(EMPTY_BOARD_FILTERS) === '', 'no filter, no query');
check(boardQuery({ ...EMPTY_BOARD_FILTERS, sprint: 'NONE', assignee: id, type: 'BUG_FIX', priority: 'HIGH', blocked: true, overdue: true }, { TESTING: 100, DONE: 150 })
  === `sprint=NONE&assignee=${id}&type=BUG_FIX&priority=HIGH&blocked=true&overdue=true&limits=TESTING%3A100%2CDONE%3A150`, 'every filter and the column limits');
const parsed = aiStudioBoardQuerySchema.parse(Object.fromEntries(new URLSearchParams(boardQuery({ ...EMPTY_BOARD_FILTERS, sprint: 'NONE', blocked: true }, { TESTING: 100 }))));
check(parsed.sprint === 'NONE' && parsed.blocked === true && parsed.overdue === false && parsed.limits.TESTING === 100 && parsed.assignee === null,
  'the server reads back what the screen sends');
check(JSON.stringify(aiStudioBoardQuerySchema.parse({})) === JSON.stringify({ sprint: null, assignee: null, type: null, priority: null, blocked: false, overdue: false, limits: {} }),
  'no query: the whole board');
check(aiStudioBoardQuerySchema.parse({ sprint: '', type: '', blocked: 'false' }).sprint === null, 'empty values are no filter');
check(!aiStudioBoardQuerySchema.safeParse({ sprint: 'nope' }).success && aiStudioBoardQuerySchema.safeParse({ sprint: id }).success, 'a sprint is NONE or an id');
check(!aiStudioBoardQuerySchema.safeParse({ type: 'NOPE' }).success && !aiStudioBoardQuerySchema.safeParse({ priority: 'NOW' }).success, 'a known type and priority');
check(!aiStudioBoardQuerySchema.safeParse({ blocked: 'yes' }).success, 'blocked is true or false');
check(aiStudioBoardQuerySchema.safeParse({ limits: 'TESTING:0' }).error?.issues[0]?.message === 'A column shows 1 to 500 cards.', 'a column shows at least one card');
check(!aiStudioBoardQuerySchema.safeParse({ limits: 'TESTING:501' }).success && !aiStudioBoardQuerySchema.safeParse({ limits: 'ARCHIVE:10' }).success
  && !aiStudioBoardQuerySchema.safeParse({ limits: 'TESTING:1.5' }).success, 'at most 500, a whole number, of a column the board has');
check(!aiStudioBoardQuerySchema.safeParse({ projectId: id }).success, 'the project comes from the address, not the query');

// ---- columns and cards
check(nextLimit({ limit: 50 }) === 100 && nextLimit({ limit: 480 }) === 500, '"Show more" asks for 50 more, at most 500');
check(moreCount({ count: 120, cards: new Array(50).fill(card()) }) === 70 && moreCount({ count: 2, cards: [card(), card()] }) === 0, 'the cards not shown yet');
check(JSON.stringify(cardFacts(card({ blocked: true, overdue: true, onHold: true, dueDate: '2026-12-01', reopenCount: 2, sprintName: 'Sprint 1', estimateHours: 6.5 }), fmt))
  === JSON.stringify(['Blocked', 'Overdue', 'On hold', 'Due [2026-12-01]', 'Reopened 2×', 'Sprint 1', '6.5 h']), 'the facts of a card, most urgent first');
check(cardFacts(card(), fmt).length === 0, 'a plain card has none');
const cols = (n: number[]) => n.map((count, i) => ({ key: 'ASSIGNED' as const, label: String(i), count, limit: 50, cards: [] }));
check(boardSummary({ columns: cols([2, 1]), hidden: 0 }) === '3 tasks on the board', 'the board counts its tasks');
check(boardSummary({ columns: cols([1]), hidden: 2 }) === '1 task on the board · 2 you cannot open', 'and those the reader cannot open, never named');
check(boardSummary({ columns: cols([0]), hidden: 0 }) === 'No task on the board', 'an empty board says so');
check(isBoard({ columns: [], people: [], sprints: [] }) && !isBoard(null) && !isBoard({ columns: 'x' }), 'an unexpected answer is not drawn');

console.log(`=== AI STUDIO BOARD UNIT CHECKS PASSED (${passed}) ===`);
