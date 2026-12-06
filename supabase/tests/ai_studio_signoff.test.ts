// AI Studio Phase 5d, without a database: the words of the sign-off section, the bodies it sends, the schemas of a QA decision, a completion
// request and a completion decision, and the board's word for a drop on Done or out of Testing (the database decides who may and whether the
// task is done, supabase/tests/ai_studio_signoff_test.sql).
import type { AiStudioSignoffRound, AiStudioTaskSignoff } from '../../shared/contracts.js';
import { aiStudioCompletionDecisionSchema, aiStudioCompletionRequestSchema, aiStudioQaDecisionSchema } from '../../shared/validation.js';
import { dropRefusal } from '../../src/components/ai-studio/boardText.js';
import {
  checksSummary, completionBody, completionDraft, completionMarksCriteria, criteriaMarks, decisionLabel, isSignoff, signoffRoundTitle, signoffStatus
} from '../../src/components/ai-studio/signoffText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const round = (over: Partial<AiStudioSignoffRound> = {}): AiStudioSignoffRound => ({
  id: '11111111-1111-4111-8111-111111111111', kind: 'COMPLETION', round: 1, current: true, submittedById: 'm', submittedByName: 'Asha', submittedAt: '2026-12-06T10:00:00Z',
  summary: 'The sign-in page is done.', documentationUpdated: true, limitations: 'none', criteria: [], decision: 'PENDING', reviewerId: null, reviewerName: null,
  comments: null, decidedAt: null, supersededAt: null, ...over
});
const signoff = (over: Partial<AiStudioTaskSignoff> = {}): AiStudioTaskSignoff => ({
  taskId: '22222222-2222-4222-8222-222222222222', version: 7, devStage: 'TESTING', lastStage: 'DEPLOYED', open: true, needsReview: true, needsQa: true,
  needsRelease: true, needsApproval: true, criteria: ['Sign in works', 'Errors are shown'], tests: { required: 2, settled: 1, results: 3 }, qaPeople: [{ id: 'q', name: 'Kiran' }],
  canDecideQa: false, canRequest: false, canDecideCompletion: false, codeSummary: 'From the review.', checks: [], rounds: [], ...over
});

// ---- words
check(decisionLabel({ kind: 'QA', decision: 'CHANGES_REQUESTED' }) === 'More testing' && decisionLabel({ kind: 'QA', decision: 'REJECTED' }) === 'Returned to development'
  && decisionLabel({ kind: 'COMPLETION', decision: 'APPROVED' }) === 'Signed off' && decisionLabel({ kind: 'COMPLETION', decision: 'PENDING' }) === 'Waiting for sign-off',
  'each decision is named for its kind');
check(signoffRoundTitle({ kind: 'QA', round: 2, current: true }) === 'QA decision 2'
  && signoffRoundTitle({ kind: 'COMPLETION', round: 1, current: false }) === 'Completion request 1 · a newer request was made', 'a round says whether it still counts');
check(checksSummary([{ ok: true }, { ok: false }, { ok: true }]) === '2 of 3 met', 'how much of the definition of done holds');

// ---- where it stands
check(signoffStatus(signoff()) === 'In testing: waits for the QA decision by Kiran.', 'in testing: who decides QA');
check(signoffStatus(signoff({ qaPeople: [] })) === 'In testing: waits for the QA decision by the Team Lead who gave the task.', 'no QA reviewer: the Team Lead');
check(signoffStatus(signoff({ canDecideQa: true })) === 'In testing: record the QA decision when the tests are done.', 'the QA reviewer is asked to decide');
check(signoffStatus(signoff({ lastStage: 'TESTING', canRequest: true, rounds: [round({ kind: 'QA', decision: 'APPROVED' })] }))
  === 'QA approved it. Ask for the completion when the checks below are met.', 'QA approved where Done is next: the assignee asks');
check(signoffStatus(signoff({ devStage: 'DEPLOYED', canRequest: true })) === 'At its last stage: ask for the completion.', 'at the last stage: the assignee asks');
check(signoffStatus(signoff({ devStage: 'DEPLOYED' })) === 'At its last stage: it waits for the assignee to ask for the completion.', 'and the others wait');
check(signoffStatus(signoff({ devStage: 'DEPLOYED', rounds: [round()], canDecideCompletion: true })) === 'Asha asks you to sign it off.', 'the approver is asked');
check(signoffStatus(signoff({ devStage: 'DEPLOYED', rounds: [round()] })) === 'Asked for the completion: it waits for the approver.', 'the assignee waits for the approver');
check(signoffStatus(signoff({ devStage: 'IN_DEVELOPMENT' })) === 'It is completed from Deployed, once the checks below are met.', 'earlier: where it completes from');
check(signoffStatus(signoff({ devStage: 'DONE', open: false })).startsWith('Done:'), 'done');

// ---- the criteria and the request body
check(JSON.stringify(criteriaMarks(['a', 'b', 'c'], new Set([0, 2]))) === '[true,false,true]', 'one mark per criterion, in order');
check(completionMarksCriteria(signoff({ needsQa: false }), false) && !completionMarksCriteria(signoff({ needsQa: false }), true), 'no QA: the approver marks the criteria');
check(completionMarksCriteria(signoff({ needsQa: false, needsApproval: false }), true) && !completionMarksCriteria(signoff({ needsQa: false, needsApproval: false }), false),
  'no QA and no approver: the assignee marks them');
check(!completionMarksCriteria(signoff(), true) && !completionMarksCriteria(signoff(), false), 'with QA: QA marked them');
check(!completionMarksCriteria(signoff({ needsQa: false, criteria: [] }), false), 'no criteria: nothing to mark');
check(completionDraft(signoff()).summary === 'From the review.' && completionDraft(signoff({ codeSummary: null })).summary === '', 'the summary starts from the code review');
const body = completionBody({ summary: '  Done well.  ', documentationUpdated: 'no', limitations: ' none ' }, 'req-12345678', 7, [true]);
check(body.summary === 'Done well.' && body.documentationUpdated === false && body.limitations === 'none' && JSON.stringify(body.criteria) === '[true]'
  && body.expectedVersion === 7 && body.clientRequestId === 'req-12345678', 'the request body', body);
check(!('documentationUpdated' in completionBody({ summary: 'x', documentationUpdated: '', limitations: '' }, 'req-12345678', undefined))
  && !('expectedVersion' in completionBody({ summary: 'x', documentationUpdated: '', limitations: '' }, 'req-12345678', undefined)), 'an unanswered question is left out');
check(isSignoff(signoff()) && !isSignoff(null) && !isSignoff({ checks: [] }) && !isSignoff({ ...signoff(), rounds: undefined }), 'only an answer it can draw');

// ---- the schemas
check(aiStudioQaDecisionSchema.safeParse({ decision: 'APPROVED', criteria: [true, true] }).success, 'QA: an approval needs no remarks');
check(aiStudioQaDecisionSchema.safeParse({ decision: 'CHANGES_REQUESTED' }).error?.issues[0]?.message === 'Say what failed or what is still to test (at least 3 characters).',
  'QA: more testing needs remarks');
check(aiStudioQaDecisionSchema.safeParse({ decision: 'PASSED' }).error?.issues[0]?.message === 'Approve, ask for more testing or return it to development.', 'QA: a known decision');
check(aiStudioQaDecisionSchema.safeParse({ decision: 'APPROVED', criteria: ['yes'] }).error?.issues[0]?.message === 'Mark each acceptance criterion as met or not met.',
  'QA: the criteria are true or false');
check(!aiStudioQaDecisionSchema.safeParse({ decision: 'APPROVED', reviewerId: 'x' }).success, 'QA: no reviewer is taken from the browser');
check(!aiStudioQaDecisionSchema.safeParse({ decision: 'APPROVED', clientRequestId: 'short' }).success, 'QA: a malformed request key is refused');
const ok = { summary: 'The sign-in page is done.', documentationUpdated: true, limitations: 'none' };
check(aiStudioCompletionRequestSchema.safeParse(ok).success, 'completion: summary, documentation and limitations');
check(aiStudioCompletionRequestSchema.safeParse({ ...ok, summary: 'Done' }).error?.issues[0]?.message === 'Say what was done (at least 10 characters).', 'completion: a real summary');
check(aiStudioCompletionRequestSchema.safeParse({ summary: ok.summary, limitations: 'none' }).error?.issues[0]?.message === 'Say whether the documentation was updated.',
  'completion: the documentation answered');
check(aiStudioCompletionRequestSchema.safeParse({ ...ok, documentationUpdated: 'yes' }).error?.issues[0]?.message === 'Say whether the documentation was updated.',
  'completion: as true or false');
check(aiStudioCompletionRequestSchema.safeParse({ ...ok, limitations: ' ' }).error?.issues[0]?.message === 'Name the known limitations, or write "none".',
  'completion: the limitations named');
check(!aiStudioCompletionRequestSchema.safeParse({ ...ok, taskId: 'x' }).success, 'completion: nothing else is taken');
check(aiStudioCompletionDecisionSchema.safeParse({ decision: 'APPROVED', criteria: [true] }).success, 'sign-off: approval');
check(aiStudioCompletionDecisionSchema.safeParse({ decision: 'REJECTED', comments: 'x' }).error?.issues[0]?.message === 'Say what needs to change (at least 3 characters).',
  'sign-off: returning needs comments');
check(!aiStudioCompletionDecisionSchema.safeParse({ decision: 'APPROVED', approvedBy: 'x' }).success, 'sign-off: no approver is taken from the browser');

// ---- the board
check(dropRefusal({ taskKey: 'CRM-0001', title: 'Login', nextStages: [], devStage: 'DEPLOYED' }, 'Done', 'DONE') === 'CRM-0001 is completed through its sign-off. Open it to ask for the completion or to sign it off.',
  'a drop on Done says the sign-off completes it');
check(dropRefusal({ taskKey: 'CRM-0001', title: 'Login', nextStages: [], devStage: 'TESTING' }, 'Release', 'RELEASE') === 'CRM-0001 leaves testing with the QA decision. Open it to record it.',
  'a drop out of Testing says QA decides');
check(dropRefusal({ taskKey: 'CRM-0001', title: 'Login', nextStages: [{ stage: 'IN_DEVELOPMENT', back: true, needsNote: true }], devStage: 'ASSIGNED' }, 'Testing')
  === 'CRM-0001 cannot go to Testing from here. Use "Move to" on the card.', 'other drops as before');

console.log(`=== AI STUDIO SIGN-OFF UNIT CHECKS PASSED (${passed}) ===`);
