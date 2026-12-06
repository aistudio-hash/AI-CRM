// AI Studio Phase 5b, without a database: the words of the test section, the bodies it sends and the schemas of a case, a result and a
// template (the database decides who may and checks everything again, supabase/tests/ai_studio_test_cases_test.sql).
import type { AiStudioTestSummary, AiStudioTestTemplate } from '../../shared/contracts.js';
import { aiStudioTestCaseAddSchema, aiStudioTestCaseUpdateSchema, aiStudioTestRunSchema, aiStudioTestTemplateSchema } from '../../shared/validation.js';
import { RESULT_LABEL, RUN_EMPTY, SOURCE_LABEL, countValue, countsText, isTests, itemsText, needsReason, parseItems, requiredText, runBody, runWho, summaryText,
  templatesFor } from '../../src/components/ai-studio/testText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const C = '11111111-1111-4111-8111-111111111111';
const summary = (over: Partial<AiStudioTestSummary> = {}): AiStudioTestSummary => ({
  total: 0, required: 0, passed: 0, failed: 0, blocked: 0, notApplicable: 0, inProgress: 0, notTested: 0, requiredOpen: 0, ...over
});
const template = (over: Partial<AiStudioTestTemplate>): AiStudioTestTemplate => ({
  id: 't', name: 'T', taskTypes: [], items: [{ title: 'One check', required: true }], active: true, version: 1, seeded: false, updatedAt: '2026-12-06T10:00:00Z',
  updatedByName: null, ...over
});

// ---- the body of a result
const body = runBody({ ...RUN_EMPTY, result: 'FAILED', failureDetails: '  A wrong code signs in ', environment: ' Local ', testsTotal: '12', testsPassed: '',
  outputExcerpt: '  1 failed\n', links: 'https://x.test/a https://x.test/a' }, C, 'req-key-000001');
check(JSON.stringify(body) === JSON.stringify({ caseId: C, result: 'FAILED', clientRequestId: 'req-key-000001', environment: 'Local', failureDetails: 'A wrong code signs in',
  testsTotal: 12, outputExcerpt: '  1 failed\n', links: ['https://x.test/a'] }), 'blank fields and unknown counts are left out; the output is kept as pasted', body);
check(!('caseId' in runBody({ ...RUN_EMPTY, result: 'PASSED', suite: 'unit' }, null, 'req-key-000001')), 'a run of the whole task names no case');
check(countValue('') === undefined && countValue(' 7 ') === 7 && Number.isNaN(countValue('seven')), 'a count: blank is unknown, never 0');
check(!aiStudioTestRunSchema.safeParse(runBody({ ...RUN_EMPTY, result: 'PASSED', testsTotal: 'seven' }, null, 'req-key-000001')).success, 'a count that is not a number is refused');

// ---- the schemas
check(aiStudioTestRunSchema.safeParse(body).success, 'the body is what the server takes');
check(!aiStudioTestRunSchema.safeParse({ result: 'PASSED', evidenceSource: 'QA_VERIFIED' }).success, 'the source is never sent');
check(!aiStudioTestRunSchema.safeParse({ result: 'NOT_TESTED' }).success, 'not tested is not recorded');
check(!aiStudioTestRunSchema.safeParse({ result: 'FAILED' }).success, 'a failure says what failed');
check(aiStudioTestRunSchema.safeParse({ result: 'FAILED', actualResult: 'It crashed' }).success, 'the actual result is enough');
check(!aiStudioTestRunSchema.safeParse({ result: 'BLOCKED', caseId: C }).success, 'a blocked test says why');
check(!aiStudioTestRunSchema.safeParse({ result: 'NOT_APPLICABLE', reason: 'Desktop only' }).success, 'not applicable is for a case');
check(aiStudioTestRunSchema.safeParse({ result: 'NOT_APPLICABLE', caseId: C }).success, 'an optional case needs no reason here (the database asks it for a required one)');
check(!aiStudioTestRunSchema.safeParse({ result: 'PASSED', testsTotal: 5, testsPassed: 4, testsFailed: 3 }).success, 'the counts add up');
check(!aiStudioTestRunSchema.safeParse({ result: 'PASSED', testsTotal: 1.5 }).success, 'a count is a whole number');
check(!aiStudioTestRunSchema.safeParse({ result: 'PASSED', links: Array.from({ length: 6 }, (_, i) => `https://x.test/${i}`) }).success, 'at most 5 links');
check(!aiStudioTestRunSchema.safeParse({ result: 'PASSED', links: ['javascript:alert(1)'] }).success, 'a link is http(s)');
check(aiStudioTestCaseAddSchema.safeParse({ title: 'Login works', required: false }).success, 'a case');
check(!aiStudioTestCaseAddSchema.safeParse({ title: 'ab' }).success, 'a title of at least 3 characters');
check(!aiStudioTestCaseAddSchema.safeParse({ title: 'Login works', taskId: C }).success, 'the task is the address, not the body');
check(!aiStudioTestCaseUpdateSchema.safeParse({}).success, 'a change changes something');
check(aiStudioTestCaseUpdateSchema.safeParse({ steps: '' }).success, 'a change may clear the steps');
check(aiStudioTestTemplateSchema.safeParse({ name: 'Mobile', items: ['Works offline', { title: 'Back button', required: false }], taskTypes: ['FEATURE'] }).success, 'a template');
check(!aiStudioTestTemplateSchema.safeParse({ name: 'Mobile', items: [] }).success, 'a template has items');
check(!aiStudioTestTemplateSchema.safeParse({ name: 'Mobile', items: ['x y z'], taskTypes: ['NOPE'] }).success, 'a known task type');

// ---- the words
check(RESULT_LABEL.NOT_TESTED === 'Not tested' && RESULT_LABEL.NOT_APPLICABLE === 'Not applicable', 'the results in words');
check(SOURCE_LABEL.DEVELOPER_SUBMITTED === 'Developer-submitted' && SOURCE_LABEL.QA_VERIFIED === 'Verified by QA', 'every record says who stands behind it');
check(runWho({ evidenceSource: 'QA_VERIFIED', testerName: 'Asha' }) === 'Verified by QA · Asha', 'who recorded it');
check(countsText({ testsTotal: null, testsPassed: null, testsFailed: null }) === null, 'no counts typed: none shown');
check(countsText({ testsTotal: 120, testsPassed: 119, testsFailed: null }) === '120 total, 119 passed (as entered)', 'the counts as typed, never completed');
check(summaryText(summary()) === 'No test case yet.', 'an empty plan');
check(summaryText(summary({ total: 12, passed: 1, blocked: 1, notApplicable: 2, inProgress: 1, notTested: 7 }))
  === '1 of 12 passed · 1 blocked · 1 in progress · 2 not applicable · 7 not tested', 'where the tests stand');
check(requiredText(summary({ total: 2, required: 2, requiredOpen: 1 })) === '1 required case has not passed yet.'
  && requiredText(summary({ total: 2, required: 2 })) === 'Every required case passed or does not apply.' && requiredText(summary({ total: 1 })) === null, 'the required cases');
check(needsReason('BLOCKED', false) && needsReason('NOT_APPLICABLE', true) && !needsReason('NOT_APPLICABLE', false) && !needsReason('PASSED', true), 'when a reason is asked for');
check(isTests({ cases: [], runs: [], canPlan: false, summary: summary() }) && !isTests(null) && !isTests({ cases: 'x' }), 'an unexpected answer is not drawn');

// ---- templates
const { suggested, others } = templatesFor([template({ id: 'a', taskTypes: ['BUG_FIX'] }), template({ id: 'b' }), template({ id: 'c', taskTypes: ['BUG_FIX'], active: false })], 'BUG_FIX');
check(suggested.map(t => t.id).join() === 'a' && others.map(t => t.id).join() === 'b', 'the templates for the task type first; one switched off is not offered');
check(JSON.stringify(parseItems(' Works offline \n\nBack button (optional)\n')) === '[{"title":"Works offline","required":true},{"title":"Back button","required":false}]',
  'items as lines; "(optional)" marks one not required');
check(itemsText(parseItems('A check\nB check (Optional)')) === 'A check\nB check (optional)', 'and back');

console.log(`=== AI STUDIO TEST CASES UNIT CHECKS PASSED (${passed}) ===`);
