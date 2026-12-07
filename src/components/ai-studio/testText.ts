import type { AiStudioTaskTests, AiStudioTaskType, AiStudioTestEvidenceSource, AiStudioTestResult, AiStudioTestRun, AiStudioTestRunResult, AiStudioTestSummary,
  AiStudioTestTemplate, AiStudioTestTemplateItem } from '../../../shared/contracts';
import { prLinks } from './reviewText';

/**
 * Phase 5b (20270414001400): the words of the test section and the bodies it sends (blank fields left out; the server's schema and the
 * database check them again). Kept apart from the components so they are tested without a browser.
 */
export const RESULT_LABEL: Record<AiStudioTestResult, string> = {
  NOT_TESTED: 'Not tested', IN_PROGRESS: 'In progress', PASSED: 'Passed', FAILED: 'Failed', BLOCKED: 'Blocked', NOT_APPLICABLE: 'Not applicable'
};
export const RESULT_TONE: Record<AiStudioTestResult, string> = {
  NOT_TESTED: 'border-slate-200 bg-slate-50 text-slate-600',
  IN_PROGRESS: 'border-blue-200 bg-blue-50 text-blue-800',
  PASSED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  FAILED: 'border-rose-200 bg-rose-50 text-rose-800',
  BLOCKED: 'border-amber-200 bg-amber-50 text-amber-800',
  NOT_APPLICABLE: 'border-slate-200 bg-white text-slate-500'
};
/** the brief: every record says whether a developer submitted it or QA verified it */
export const SOURCE_LABEL: Record<AiStudioTestEvidenceSource, string> = { DEVELOPER_SUBMITTED: 'Developer-submitted', QA_VERIFIED: 'Verified by QA' };
/** the results a person records, in the order offered ("Not tested" is a case nobody ran) */
export const RUN_RESULTS: AiStudioTestRunResult[] = ['PASSED', 'FAILED', 'BLOCKED', 'IN_PROGRESS', 'NOT_APPLICABLE'];

export type RunDraft = {
  result: AiStudioTestRunResult | ''; actualResult: string; environment: string; failureDetails: string; reason: string; notes: string;
  command: string; suite: string; testsTotal: string; testsPassed: string; testsFailed: string; outputExcerpt: string; links: string;
};
export const RUN_EMPTY: RunDraft = {
  result: '', actualResult: '', environment: '', failureDetails: '', reason: '', notes: '', command: '', suite: '', testsTotal: '', testsPassed: '',
  testsFailed: '', outputExcerpt: '', links: ''
};

/** a count as typed: blank is unknown (never made up); anything but a whole number is sent as it is, for the schema to refuse */
export const countValue = (s: string): number | undefined => (s.trim() === '' ? undefined : Number(s.trim()));

/** the body of a result; caseId null is a run of the whole task */
export function runBody(d: RunDraft, caseId: string | null, clientRequestId: string) {
  const text = (k: 'actualResult' | 'environment' | 'failureDetails' | 'reason' | 'notes' | 'command' | 'suite') => (d[k].trim() ? { [k]: d[k].trim() } : {});
  const count = (k: 'testsTotal' | 'testsPassed' | 'testsFailed') => (countValue(d[k]) === undefined ? {} : { [k]: countValue(d[k]) });
  const links = prLinks(d.links);
  return {
    ...(caseId ? { caseId } : {}), result: d.result, clientRequestId,
    ...text('actualResult'), ...text('environment'), ...text('failureDetails'), ...text('reason'), ...text('notes'), ...text('command'), ...text('suite'),
    ...count('testsTotal'), ...count('testsPassed'), ...count('testsFailed'),
    // the output is kept as pasted
    ...(d.outputExcerpt.trim() ? { outputExcerpt: d.outputExcerpt } : {}),
    ...(links.length ? { links } : {})
  };
}

/** which fields a result asks for */
export const needsFailure = (r: RunDraft['result']) => r === 'FAILED';
export const needsReason = (r: RunDraft['result'], required: boolean) => r === 'BLOCKED' || (r === 'NOT_APPLICABLE' && required);

/** where the tests stand, in one line */
export function summaryText(s: AiStudioTestSummary): string {
  if (!s.total) return 'No test case yet.';
  const parts = [`${s.passed} of ${s.total} passed`];
  if (s.failed) parts.push(`${s.failed} failed`);
  if (s.blocked) parts.push(`${s.blocked} blocked`);
  if (s.inProgress) parts.push(`${s.inProgress} in progress`);
  if (s.notApplicable) parts.push(`${s.notApplicable} not applicable`);
  if (s.notTested) parts.push(`${s.notTested} not tested`);
  return parts.join(' · ');
}
export function requiredText(s: AiStudioTestSummary): string | null {
  if (!s.required) return null;
  if (!s.requiredOpen) return 'Every required case passed or does not apply.';
  return s.requiredOpen === 1 ? '1 required case has not passed yet.' : `${s.requiredOpen} required cases have not passed yet.`;
}

/** the counts exactly as the person typed them; nothing when none was typed */
export function countsText(r: Pick<AiStudioTestRun, 'testsTotal' | 'testsPassed' | 'testsFailed'>): string | null {
  const bits = [
    r.testsTotal !== null ? `${r.testsTotal} total` : null,
    r.testsPassed !== null ? `${r.testsPassed} passed` : null,
    r.testsFailed !== null ? `${r.testsFailed} failed` : null
  ].filter(Boolean);
  return bits.length ? `${bits.join(', ')} (as entered)` : null;
}

/** "Verified by QA · Asha" */
export const runWho = (r: Pick<AiStudioTestRun, 'evidenceSource' | 'testerName'>): string => `${SOURCE_LABEL[r.evidenceSource]} · ${r.testerName ?? 'someone'}`;

/** an answer the section can draw (anything else is not shown) */
export const isTests = (x: unknown): x is AiStudioTaskTests =>
  !!x && typeof x === 'object' && Array.isArray((x as AiStudioTaskTests).cases) && Array.isArray((x as AiStudioTaskTests).runs)
  && typeof (x as AiStudioTaskTests).canPlan === 'boolean' && !!(x as AiStudioTaskTests).summary;

/** the active templates, the ones for the task's type first */
export function templatesFor(templates: AiStudioTestTemplate[], taskType: AiStudioTaskType | null): { suggested: AiStudioTestTemplate[]; others: AiStudioTestTemplate[] } {
  const active = templates.filter(t => t.active);
  const fits = (t: AiStudioTestTemplate) => !!taskType && t.taskTypes.includes(taskType);
  return { suggested: active.filter(fits), others: active.filter(t => !fits(t)) };
}

/** a template's items edited as text: one per line, "(optional)" at the end of a line that is not required */
const OPTIONAL = /\s*\(optional\)\s*$/i;
export const itemsText = (items: AiStudioTestTemplateItem[]): string => items.map(i => (i.required ? i.title : `${i.title} (optional)`)).join('\n');
export const parseItems = (text: string): AiStudioTestTemplateItem[] => text.split('\n').map(l => l.trim()).filter(Boolean)
  .map(l => ({ title: l.replace(OPTIONAL, '').trim(), required: !OPTIONAL.test(l) }));
