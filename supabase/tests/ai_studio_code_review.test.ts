// AI Studio Phase 5a, without a database: the words of the code review section, the body it sends and the schemas of a submission and a
// decision (the database decides who may and checks everything again, supabase/tests/ai_studio_code_review_test.sql).
import type { AiStudioReviewRound, AiStudioTaskReviews } from '../../shared/contracts.js';
import { aiStudioReviewDecisionSchema, aiStudioReviewSubmitSchema } from '../../shared/validation.js';
import { dropRefusal } from '../../src/components/ai-studio/boardText.js';
import { DECISION_LABEL, REVIEW_EMPTY, isReviews, linkNote, prLinks, reviewBody, reviewStatus, roundTitle } from '../../src/components/ai-studio/reviewText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const round = (over: Partial<AiStudioReviewRound> = {}): AiStudioReviewRound => ({
  id: '11111111-1111-4111-8111-111111111111', kind: 'CODE', round: 1, current: true, submittedById: null, submittedByName: 'Asha', submittedAt: '2026-12-06T10:00:00Z',
  repositoryUrl: null, branch: null, prUrls: [], commitRef: null, summary: 'The login form is done.', filesSummary: null, decisions: null, limitations: null,
  evidenceSource: 'MANUAL', decision: 'PENDING', reviewerId: null, reviewerName: null, comments: null, decidedAt: null, supersededAt: null, ...over
});
const reviews = (over: Partial<AiStudioTaskReviews> = {}): AiStudioTaskReviews => ({
  taskId: '22222222-2222-4222-8222-222222222222', version: 4, devStage: 'IN_DEVELOPMENT', needsReview: true, canSubmit: false, canDecide: false,
  reviewers: [], rounds: [], ...over
});

// ---- the body
check(JSON.stringify(prLinks(' https://x.test/pr/1\nhttps://x.test/pr/2, https://x.test/pr/1 ')) === '["https://x.test/pr/1","https://x.test/pr/2"]',
  'the links one per line, each once');
const body = reviewBody({ ...REVIEW_EMPTY, summary: '  The login form is done.  ', branch: ' feature/login ', prUrls: 'https://x.test/pr/7' }, 'req-key-000001', 4);
check(JSON.stringify(body) === '{"summary":"The login form is done.","clientRequestId":"req-key-000001","branch":"feature/login","prUrls":["https://x.test/pr/7"],"expectedVersion":4}',
  'blank fields are left out; the version and the request key go with it', body);
check(!('prUrls' in reviewBody({ ...REVIEW_EMPTY, summary: 'Something done here' }, 'req-key-000001')), 'no links: none sent');

// ---- the schemas
check(aiStudioReviewSubmitSchema.safeParse(body).success, 'the body is what the server takes');
check(!aiStudioReviewSubmitSchema.safeParse({ summary: 'done' }).success, 'a summary of at least 10 characters');
check(!aiStudioReviewSubmitSchema.safeParse({ summary: 'The login form is done.', repositoryUrl: 'javascript:alert(1)' }).success, 'a link is http(s)');
check(!aiStudioReviewSubmitSchema.safeParse({ summary: 'The login form is done.', prUrls: ['https://x.test/<b>'] }).success, 'a link carries no markup');
check(!aiStudioReviewSubmitSchema.safeParse({ summary: 'The login form is done.', prUrls: Array.from({ length: 11 }, (_, i) => `https://x.test/pr/${i}`) }).success,
  'at most 10 pull request links');
check(!aiStudioReviewSubmitSchema.safeParse({ summary: 'The login form is done.', branch: 'my branch' }).success, 'a branch has no spaces');
check(!aiStudioReviewSubmitSchema.safeParse({ summary: 'The login form is done.', commitRef: 'a b' }).success, 'a commit is a hash or a tag');
check(!aiStudioReviewSubmitSchema.safeParse({ summary: 'The login form is done.', taskId: 'x' }).success, 'nothing else is taken (the task is the address)');
check(aiStudioReviewDecisionSchema.safeParse({ decision: 'APPROVED' }).success, 'an approval needs no comment');
check(!aiStudioReviewDecisionSchema.safeParse({ decision: 'CHANGES_REQUESTED', comments: 'no' }).success, 'changes need a comment of at least 3 characters');
check(aiStudioReviewDecisionSchema.safeParse({ decision: 'REJECTED', comments: 'Not the agreed approach' }).success, 'a rejection with its reason');
check(!aiStudioReviewDecisionSchema.safeParse({ decision: 'PENDING' }).success, 'a decision is made, not left pending');
check(!aiStudioReviewDecisionSchema.safeParse({ decision: 'APPROVED', reviewerId: 'x' }).success, 'the reviewer is the signed-in person, never sent');

// ---- the words
check(roundTitle(round()) === 'Round 1', 'the current round');
check(roundTitle(round({ round: 1, current: false, decision: 'APPROVED' })) === 'Round 1 · this approval no longer applies (new work was submitted)', 'an approval a new round replaced');
check(roundTitle(round({ round: 2, current: false })) === 'Round 2 · a newer round was submitted', 'a round superseded before anyone decided');
check(linkNote(round()) === 'Entered by Asha, not verified', 'the links are never presented as checked');
check(DECISION_LABEL.CHANGES_REQUESTED === 'Changes requested', 'the decision in words');
check(reviewStatus(reviews({ needsReview: false })) === null, 'a type without review: no section');
check(reviewStatus(reviews({ canSubmit: true }))?.startsWith('Nothing is submitted for review yet. Submit'), 'nothing submitted: the assignee is asked to submit');
check(reviewStatus(reviews({ rounds: [round()], reviewers: [{ id: 'r', name: 'Ravi' }] })) === 'Round 1 waits for review by Ravi.', 'waiting for the named reviewer');
check(reviewStatus(reviews({ rounds: [round()] })) === 'Round 1 waits for review by the Team Lead who gave the task.', 'with nobody named, the Team Lead');
check(reviewStatus(reviews({ rounds: [round({ decision: 'CHANGES_REQUESTED', reviewerName: 'Ravi' })] }))?.includes('changes requested by Ravi. Submit a new round'), 'changes asked for');
check(reviewStatus(reviews({ needsReview: false, rounds: [round({ decision: 'APPROVED', reviewerName: 'Ravi' })] })) === 'Round 1 was approved by Ravi.', 'past rounds stay readable');
check(isReviews(reviews()) && !isReviews(null) && !isReviews({ rounds: 'x' }), 'an unexpected answer is not drawn');

// ---- the board
check(dropRefusal({ taskKey: 'CRM-0001', title: 'Login', nextStages: [], devStage: 'IN_DEVELOPMENT' }, 'Code review', 'CODE_REVIEW') === 'Open CRM-0001 and submit the work for code review.',
  'a drop into code review says how to get there');
check(dropRefusal({ taskKey: 'CRM-0001', title: 'Login', nextStages: [], devStage: 'CODE_REVIEW' }, 'Testing', 'TESTING').includes('when its review is decided'),
  'a drop out of code review says the review decides');

console.log(`=== AI STUDIO CODE REVIEW UNIT CHECKS PASSED (${passed}) ===`);
