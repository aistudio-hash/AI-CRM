// AI Studio Phase 8b (20270414002400, D7), without a database: the draft form's checks (the same as the server's), the preview query, and
// the words for scores and evidence (who may change or read the scorecard is the database's: ai_studio_scorecard_draft_test.sql).
import { aiStudioScorecardDraftSchema, aiStudioScorecardPreviewQuerySchema } from '../../shared/validation.js';
import type { AiStudioScorecardEvidence } from '../../shared/contracts.js';
import { draftError, evidenceText, scoreDelta, scoreText, weightsForm, weightsTotal } from '../../src/components/ai-studio/scorecardText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

const brief = { delivery: 25, quality: 25, testing: 20, ownership: 10, team: 10, documentation: 10 };
const draft = (v: unknown) => aiStudioScorecardDraftSchema.safeParse(v);
check(draft({ weights: brief, teamTarget: 8 }).success, 'the brief\'s weights and a target');
check(draft({ weights: { ...brief, delivery: '25' }, teamTarget: '8', note: '', expectedRevision: '2' }).success, 'numbers from a form are read as numbers');
const sum = draft({ weights: { ...brief, delivery: 30 }, teamTarget: 8 });
check(!sum.success && sum.error.issues[0].message === 'The weights must add up to 100.', 'the weights add up to 100');
check(!draft({ weights: { ...brief, delivery: 24.5, quality: 25.5 }, teamTarget: 8 }).success, 'whole numbers');
check(!draft({ weights: { ...brief, delivery: -5, quality: 55 }, teamTarget: 8 }).success && !draft({ weights: { ...brief, delivery: 101, quality: -51 }, teamTarget: 8 }).success, 'from 0 to 100');
const { team: _t, ...five } = brief;
check(!draft({ weights: five, teamTarget: 8 }).success && !draft({ weights: { ...brief, speed: 0 }, teamTarget: 8 }).success, 'the six categories, no more, no fewer');
check(!draft({ weights: brief, teamTarget: 0 }).success && !draft({ weights: brief, teamTarget: 101 }).success && !draft({ weights: brief }).success, 'a team target of 1 to 100');
check(!draft({ weights: brief, teamTarget: 8, note: 'x'.repeat(2001) }).success, 'a note of at most 2000 characters');
check(!draft({ weights: brief, teamTarget: 8, status: 'APPROVED' }).success && !draft({ weights: brief, teamTarget: 8, version: 2 }).success,
  'nothing else (no approval, no version from the browser)');

const q = (v: unknown) => aiStudioScorecardPreviewQuerySchema.safeParse(v);
check(q({ from: '2026-11-01', to: '2026-11-30' }).success && q({ from: '2026-11-01', to: '2026-11-30', leadId: '' }).success, 'a period; an empty team is every member');
check(!q({ from: '2026-11-30', to: '2026-11-01' }).success && !q({ from: '2026-01-01', to: '2026-06-30' }).success && !q({ from: '1 Nov', to: '2026-11-30' }).success,
  'the period starts before it ends, at most 93 days, as dates');
check(!q({ from: '2026-11-01', to: '2026-11-30', leadId: 'nope' }).success, 'a team by its id');

// the form
check(weightsTotal({ delivery: '30', quality: '25', testing: '', ownership: 'x', team: 10, documentation: 10 }) === 75, 'the total counts what is a number');
check(draftError(weightsForm(brief), '8', '') === null && draftError({ ...weightsForm(brief), delivery: '35' }, '8', '') === 'The weights must add up to 100.',
  'the form says the same as the server');
check(draftError(weightsForm(brief), '0', '') === 'The team contribution target is 1 to 100 per 30 days.', 'and about the target');

// the words
check(scoreText(null) === 'No data' && scoreText(undefined) === 'No data' && scoreText(0) === '0' && scoreText(62.4) === '62.4', 'no data is not zero');
check(scoreDelta(60, 62.4) === '+2.4' && scoreDelta(70, 62.4) === '−7.6' && scoreDelta(62.4, 62.4) === '±0' && scoreDelta(null, 50) === null, 'the difference from the current score');
const ev: AiStudioScorecardEvidence = {
  delivery: { onTime: 1, completedWithDeadline: 2 }, quality: { firstRoundApprovals: 1, codeApprovals: 2, neverReopened: 2, completed: 3 },
  testing: { firstRoundQa: 1, qaApprovals: 1 }, ownership: { followedUp: 1, changesRequested: 1 }, team: { reviews: 1, helpedTasks: 0, target: 1.9 },
  documentation: { approvalPct: null, consistencyPct: 0, approved: 0, submitted: 0 }
};
check(evidenceText('delivery', ev) === '1 of 2 completed on time', 'delivery in words');
check(evidenceText('quality', ev) === '1 of 2 code reviews approved in the first round · 2 of 3 completed tasks never reopened', 'quality in words');
check(evidenceText('team', ev) === '1 review for others · 0 tasks of others worked on · target 1.9', 'team contribution in words');
check(evidenceText('documentation', ev) === 'Reports approved: no data% · consistency: 0%', 'documentation in words');
const none: AiStudioScorecardEvidence = { ...ev, delivery: { onTime: 0, completedWithDeadline: 0 }, quality: { firstRoundApprovals: 0, codeApprovals: 0, neverReopened: 0, completed: 0 },
  testing: { firstRoundQa: 0, qaApprovals: 0 }, ownership: { followedUp: 0, changesRequested: 0 }, team: { reviews: 0, helpedTasks: 0, target: 8 },
  documentation: { approvalPct: null, consistencyPct: null, approved: null, submitted: null } };
check(evidenceText('delivery', none) === 'No task with a deadline completed' && evidenceText('quality', none) === 'No code review approved and no task completed'
  && evidenceText('testing', none) === 'No QA approval' && evidenceText('ownership', none) === 'No change was requested'
  && evidenceText('team', none) === 'No review and no work on other people\'s tasks' && evidenceText('documentation', none) === 'No daily report expected or submitted',
  'each category says when there was nothing to count');

console.log(`=== ${passed} AI STUDIO SCORECARD DRAFT UNIT CHECKS PASSED ===`);
