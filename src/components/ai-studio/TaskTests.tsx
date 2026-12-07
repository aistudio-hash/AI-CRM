import React, { useCallback, useEffect, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import type { AiStudioTaskEvidence, AiStudioTaskTests, AiStudioTaskType, AiStudioTestCase, AiStudioTestRun, AiStudioTestTemplate } from '../../../shared/contracts';
import { aiStudioTestCaseAddSchema, aiStudioTestCaseUpdateSchema, aiStudioTestRunSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field } from '../team-member/pipeline/shared';
import { fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { RESULT_LABEL, RESULT_TONE, RUN_EMPTY, RUN_RESULTS, countsText, isTests, needsFailure, needsReason, requiredText, runBody, runWho, summaryText,
  templatesFor, type RunDraft } from './testText';
import { newRequestId } from './taskFieldsDraft';
import { isEvidence } from './evidenceText';
import { EvidenceContext, RunEvidence } from './TestEvidence';
import { dateTimeText } from './ui';
import { noActions } from './taskCancelText';

/**
 * Phase 5b (20270414001400): the test plan and its results in the task window. The assignee, the Team Lead who gave the task and its QA
 * reviewer write the cases (by hand, from a template, from the acceptance criteria); the people working on the task record results. Every
 * result says who recorded it and whether it is developer-submitted or verified by QA (the database decides which, never the browser);
 * counts are shown exactly as typed. A case that was run keeps its words. Before the migration the API answers null: nothing is shown.
 */

const ResultBadge: React.FC<{ result: AiStudioTestCase['result'] }> = ({ result }) => (
  <span className={`inline-flex shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${RESULT_TONE[result]}`} data-testid="test-result">{RESULT_LABEL[result]}</span>
);

const Line: React.FC<{ label: string; value: string | null; mono?: boolean }> = ({ label, value, mono }) => value ? (
  <p className="break-words"><span className="font-semibold text-slate-500">{label}: </span><span className={mono ? 'whitespace-pre-wrap font-mono' : 'whitespace-pre-wrap'}>{value}</span></p>
) : null;

const RunItem: React.FC<{ r: AiStudioTestRun; showCase?: boolean }> = ({ r, showCase }) => (
  <li className="rounded-md border border-slate-100 bg-white p-2 text-xs text-slate-700" data-testid="test-run">
    <div className="flex flex-wrap items-center gap-2">
      <ResultBadge result={r.result} />
      <span className={r.evidenceSource === 'QA_VERIFIED' ? 'font-semibold text-emerald-800' : 'text-slate-600'} data-testid="test-run-source">{runWho(r)}</span>
      <span className="text-slate-400">{dateTimeText(r.runAt)}</span>
    </div>
    <div className="mt-1 space-y-0.5">
      {showCase && <Line label="Case" value={r.caseTitle ?? 'The whole task'} />}
      <Line label="Suite" value={r.suite} />
      <Line label="Command" value={r.command} mono />
      <Line label="Tests" value={countsText(r)} />
      <Line label="Actual result" value={r.actualResult} />
      <Line label="Environment" value={r.environment} />
      <Line label="What failed" value={r.failureDetails} />
      <Line label="Reason" value={r.reason} />
      <Line label="Notes" value={r.notes} />
      {r.outputExcerpt && <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-mono text-[11px]" data-testid="test-run-output">{r.outputExcerpt}</pre>}
      {r.links.map(u => <p key={u} className="break-all">Link: <a href={u} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">{u}</a></p>)}
    </div>
    {/* 20270414001500: its evidence files */}
    <RunEvidence runId={r.id} />
  </li>
);

/** recording a result of a case, or of the whole task (caseId null) */
const RunForm: React.FC<{ tests: AiStudioTaskTests; testCase: AiStudioTestCase | null; onCancel: () => void; onDone: (v: AiStudioTaskTests) => void }> = ({ tests, testCase, onCancel, onDone }) => {
  const [draft, setDraft] = useState<RunDraft>(RUN_EMPTY);
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [terminal, setTerminal] = useState(!testCase);
  const set = <K extends keyof RunDraft>(k: K, v: RunDraft[K]) => setDraft(d => ({ ...d, [k]: v }));
  const id = (k: string) => `test-run-${testCase?.id ?? 'task'}-${k}`;
  const required = testCase?.required ?? false;
  const save = async () => {
    if (!draft.result) { setError('Choose the result.'); return; }
    const parsed = aiStudioTestRunSchema.safeParse(runBody(draft, testCase?.id ?? null, requestId));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the fields.'); return; }
    setSaving(true);
    setError('');
    try {
      const v = await aiStudioApi.recordTestRun(tests.taskId, parsed.data);
      toast.success(`Recorded: ${RESULT_LABEL[parsed.data.result].toLowerCase()}.`);
      onDone(v);
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  const results = testCase ? RUN_RESULTS : RUN_RESULTS.filter(r => r !== 'NOT_APPLICABLE');
  return (
    <form className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3" data-testid="test-run-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-slate-600">{testCase ? `Result of "${testCase.title}"` : 'Result of a run of the whole task'}</legend>
        <div className="flex flex-wrap gap-2">
          {results.map(r => (
            <label key={r} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold focus-within:ring-2 focus-within:ring-blue-500 ${draft.result === r ? RESULT_TONE[r] : 'border-slate-200 bg-white text-slate-600'}`}>
              <input type="radio" name={id('result')} value={r} checked={draft.result === r} onChange={() => set('result', r)} disabled={saving} className="sr-only" />
              {RESULT_LABEL[r]}
            </label>
          ))}
        </div>
      </fieldset>
      {needsFailure(draft.result) && (
        <Field label="What failed" htmlFor={id('fail')} required>
          <textarea id={id('fail')} className={textareaCls} rows={2} maxLength={4000} value={draft.failureDetails} onChange={e => set('failureDetails', e.target.value)} disabled={saving} />
        </Field>
      )}
      {(needsReason(draft.result, required) || draft.result === 'NOT_APPLICABLE') && (
        <Field label={draft.result === 'BLOCKED' ? 'What blocks the test' : 'Why it does not apply'} htmlFor={id('reason')} required={needsReason(draft.result, required)}>
          <textarea id={id('reason')} className={textareaCls} rows={2} maxLength={2000} value={draft.reason} onChange={e => set('reason', e.target.value)} disabled={saving} />
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Actual result" htmlFor={id('actual')}>
          <textarea id={id('actual')} className={textareaCls} rows={2} maxLength={4000} value={draft.actualResult} onChange={e => set('actualResult', e.target.value)} disabled={saving} />
        </Field>
        <Field label="Environment" htmlFor={id('env')}>
          <input id={id('env')} className={fieldCls} maxLength={100} placeholder="Local, test site…" value={draft.environment} onChange={e => set('environment', e.target.value)} disabled={saving} />
        </Field>
      </div>
      {!terminal ? (
        <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => setTerminal(true)}>Add the command, the suite and its output</button>
      ) : (
        <div className="space-y-3 rounded-md border border-slate-200 bg-white p-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Command" htmlFor={id('cmd')}>
              <input id={id('cmd')} className={fieldCls} maxLength={500} placeholder="npm run test:unit" value={draft.command} onChange={e => set('command', e.target.value)} disabled={saving} />
            </Field>
            <Field label="Suite" htmlFor={id('suite')}>
              <input id={id('suite')} className={fieldCls} maxLength={200} value={draft.suite} onChange={e => set('suite', e.target.value)} disabled={saving} />
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Tests run" htmlFor={id('total')}>
              <input id={id('total')} inputMode="numeric" className={fieldCls} value={draft.testsTotal} onChange={e => set('testsTotal', e.target.value)} disabled={saving} />
            </Field>
            <Field label="Tests passed" htmlFor={id('passed')}>
              <input id={id('passed')} inputMode="numeric" className={fieldCls} value={draft.testsPassed} onChange={e => set('testsPassed', e.target.value)} disabled={saving} />
            </Field>
            <Field label="Tests failed" htmlFor={id('failed')}>
              <input id={id('failed')} inputMode="numeric" className={fieldCls} value={draft.testsFailed} onChange={e => set('testsFailed', e.target.value)} disabled={saving} />
            </Field>
          </div>
          <p className="text-xs text-slate-500">Leave a number empty when you do not know it. Nothing is counted for you.</p>
          <Field label="Relevant output" htmlFor={id('output')}>
            <textarea id={id('output')} className={`${textareaCls} font-mono text-xs`} rows={4} maxLength={4000} value={draft.outputExcerpt} onChange={e => set('outputExcerpt', e.target.value)} disabled={saving} />
          </Field>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Links (one per line)" htmlFor={id('links')}>
          <textarea id={id('links')} className={textareaCls} rows={2} value={draft.links} onChange={e => set('links', e.target.value)} disabled={saving} />
        </Field>
        <Field label="Notes" htmlFor={id('notes')}>
          <textarea id={id('notes')} className={textareaCls} rows={2} maxLength={2000} value={draft.notes} onChange={e => set('notes', e.target.value)} disabled={saving} />
        </Field>
      </div>
      <p className="text-xs text-slate-500">{tests.iAmQa ? 'You are the QA reviewer on this task: your result is marked "Verified by QA".' : 'Your result is marked "Developer-submitted".'}</p>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Record the result'}</button>
      </div>
    </form>
  );
};

type CaseDraft = { title: string; steps: string; expectedResult: string; required: boolean };

/** adding a case, or changing one never run */
const CaseForm: React.FC<{ tests: AiStudioTaskTests; testCase?: AiStudioTestCase; onCancel: () => void; onDone: (v: AiStudioTaskTests) => void }> = ({ tests, testCase, onCancel, onDone }) => {
  const [draft, setDraft] = useState<CaseDraft>({ title: testCase?.title ?? '', steps: testCase?.steps ?? '', expectedResult: testCase?.expectedResult ?? '', required: testCase?.required ?? true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const id = (k: string) => `test-case-${testCase?.id ?? 'new'}-${k}`;
  const save = async () => {
    // a new case leaves blank fields out; a change sends them empty, which clears them
    const add = aiStudioTestCaseAddSchema.safeParse({ title: draft.title.trim(), steps: draft.steps.trim() || undefined, expectedResult: draft.expectedResult.trim() || undefined, required: draft.required });
    const update = aiStudioTestCaseUpdateSchema.safeParse({ title: draft.title.trim(), steps: draft.steps.trim(), expectedResult: draft.expectedResult.trim(), required: draft.required });
    const parsed = testCase ? update : add;
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the fields.'); return; }
    setSaving(true);
    setError('');
    try {
      const v = testCase && update.success ? await aiStudioApi.updateTestCase(testCase.id, update.data)
        : add.success ? await aiStudioApi.addTestCase(tests.taskId, add.data) : null;
      if (!v) return;
      toast.success(testCase ? 'The test case is saved.' : v.duplicate ? 'This case is already in the plan.' : 'The test case is added.');
      onDone(v);
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  return (
    <form className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3" data-testid="test-case-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <Field label="Test case" htmlFor={id('title')} required>
        <input id={id('title')} className={fieldCls} maxLength={200} value={draft.title} onChange={e => setDraft(d => ({ ...d, title: e.target.value }))} disabled={saving} required />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Steps" htmlFor={id('steps')}>
          <textarea id={id('steps')} className={textareaCls} rows={2} maxLength={2000} value={draft.steps} onChange={e => setDraft(d => ({ ...d, steps: e.target.value }))} disabled={saving} />
        </Field>
        <Field label="Expected result" htmlFor={id('expected')}>
          <textarea id={id('expected')} className={textareaCls} rows={2} maxLength={2000} value={draft.expectedResult} onChange={e => setDraft(d => ({ ...d, expectedResult: e.target.value }))} disabled={saving} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" className="h-4 w-4" checked={draft.required} onChange={e => setDraft(d => ({ ...d, required: e.target.checked }))} disabled={saving} />
        Required (it must pass, or not apply with a reason)
      </label>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : testCase ? 'Save' : 'Add the case'}</button>
      </div>
    </form>
  );
};

/** removing a case: one that was run needs a reason */
const RemoveForm: React.FC<{ testCase: AiStudioTestCase; onCancel: () => void; onDone: (v: AiStudioTaskTests) => void }> = ({ testCase, onCancel, onDone }) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const run = testCase.runCount > 0;
  const remove = async () => {
    if (run && reason.trim().length < 3) { setError('Say why a case that was run leaves the plan (at least 3 characters).'); return; }
    setSaving(true);
    setError('');
    try {
      const v = await aiStudioApi.removeTestCase(testCase.id, reason.trim() || undefined);
      toast.success('The case left the plan. It stays readable below.');
      onDone(v);
    } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  return (
    <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50/40 p-3" data-testid="test-remove-form">
      <Field label={run ? 'Why it leaves the plan' : 'Why it leaves the plan (optional)'} htmlFor={`test-remove-${testCase.id}`} required={run}>
        <textarea id={`test-remove-${testCase.id}`} className={textareaCls} rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} disabled={saving} />
      </Field>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="button" className={primaryBtn} onClick={() => void remove()} disabled={saving}>{saving ? 'Removing…' : 'Remove the case'}</button>
      </div>
    </div>
  );
};

type Open = { kind: 'run' | 'edit' | 'remove' | 'history'; caseId: string } | null;

const CaseItem: React.FC<{ tests: AiStudioTaskTests; c: AiStudioTestCase; open: Open; setOpen: (o: Open) => void; done: (v: AiStudioTaskTests) => void }> = ({ tests, c, open, setOpen, done }) => {
  const mine = open?.caseId === c.id ? open.kind : null;
  const history = tests.runs.filter(r => r.caseId === c.id);
  return (
    <li className="rounded-lg border border-slate-200 p-3" data-testid="test-case" data-result={c.result}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold text-slate-800">{c.title}{!c.required && <span className="ml-1.5 text-xs font-normal text-slate-500">(optional)</span>}</p>
          <p className="text-xs text-slate-500">
            {c.latestRunAt && c.latestSource ? `${runWho({ evidenceSource: c.latestSource, testerName: c.latestTesterName })} · ${dateTimeText(c.latestRunAt)}` : 'Nobody ran it yet'}
            {c.templateName ? ` · from "${c.templateName}"` : c.source === 'ACCEPTANCE' ? ' · from the acceptance criteria' : ''}
          </p>
        </div>
        <ResultBadge result={c.result} />
      </div>
      {(c.steps || c.expectedResult) && (
        <div className="mt-1 space-y-0.5 text-xs text-slate-700"><Line label="Steps" value={c.steps} /><Line label="Expected" value={c.expectedResult} /></div>
      )}
      <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
        {tests.canRun && <button type="button" className="text-blue-700 hover:underline" onClick={() => setOpen(mine === 'run' ? null : { kind: 'run', caseId: c.id })} data-testid="test-record">Record result</button>}
        {c.runCount > 0 && <button type="button" className="text-slate-600 hover:underline" onClick={() => setOpen(mine === 'history' ? null : { kind: 'history', caseId: c.id })}>{mine === 'history' ? 'Hide history' : `History (${c.runCount})`}</button>}
        {c.canEdit && <button type="button" className="text-slate-600 hover:underline" onClick={() => setOpen(mine === 'edit' ? null : { kind: 'edit', caseId: c.id })}>Edit</button>}
        {c.canRemove && <button type="button" className="text-rose-700 hover:underline" onClick={() => setOpen(mine === 'remove' ? null : { kind: 'remove', caseId: c.id })}>Remove</button>}
      </div>
      {mine === 'run' && <div className="mt-2"><RunForm tests={tests} testCase={c} onCancel={() => setOpen(null)} onDone={done} /></div>}
      {mine === 'edit' && <div className="mt-2"><CaseForm tests={tests} testCase={c} onCancel={() => setOpen(null)} onDone={done} /></div>}
      {mine === 'remove' && <div className="mt-2"><RemoveForm testCase={c} onCancel={() => setOpen(null)} onDone={done} /></div>}
      {mine === 'history' && (
        <ol className="mt-2 space-y-1.5" aria-label={`History of ${c.title}`}>
          {history.map(r => <RunItem key={r.id} r={r} />)}
          {history.length < c.runCount && <li className="text-xs text-slate-500">Older results are not shown.</li>}
        </ol>
      )}
    </li>
  );
};

const PlanTools: React.FC<{ tests: AiStudioTaskTests; taskType: AiStudioTaskType | null; onDone: (v: AiStudioTaskTests) => void }> = ({ tests, taskType, onDone }) => {
  const [templates, setTemplates] = useState<AiStudioTestTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    aiStudioApi.testTemplates().then(x => { if (live) setTemplates(x?.templates ?? []); }, () => { if (live) setTemplates([]); });
    return () => { live = false; };
  }, []);
  const { suggested, others } = templatesFor(templates ?? [], taskType);
  const fromTemplate = async () => {
    if (!templateId) { setError('Choose a template.'); return; }
    setBusy(true);
    setError('');
    try {
      const v = await aiStudioApi.testCasesFromTemplate(tests.taskId, templateId);
      toast.success(v.added ? `${v.added} case${v.added === 1 ? '' : 's'} added.` : 'Every item of the template is already in the plan.');
      setTemplateId('');
      onDone(v);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  const fromCriteria = async () => {
    setBusy(true);
    setError('');
    try {
      const v = await aiStudioApi.testCasesFromCriteria(tests.taskId);
      toast.success(v.added ? `${v.added} case${v.added === 1 ? '' : 's'} added from the acceptance criteria.` : 'Every acceptance criterion is already a case.');
      onDone(v);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        {!adding && <button type="button" className={ghostBtn} onClick={() => setAdding(true)} disabled={busy} data-testid="test-add">Add a test case</button>}
        {tests.hasCriteria && <button type="button" className={ghostBtn} onClick={() => void fromCriteria()} disabled={busy} data-testid="test-from-criteria">From the acceptance criteria</button>}
        {(suggested.length > 0 || others.length > 0) && (
          <div className="flex items-end gap-2">
            <label className="sr-only" htmlFor={`test-template-${tests.taskId}`}>Template</label>
            <select id={`test-template-${tests.taskId}`} className={`${fieldCls} w-56`} value={templateId} onChange={e => setTemplateId(e.target.value)} disabled={busy} data-testid="test-template">
              <option value="">From a template…</option>
              {suggested.length > 0 && <optgroup label="For this type of task">{suggested.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
              {others.length > 0 && <optgroup label={suggested.length ? 'Other templates' : 'Templates'}>{others.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
            </select>
            <button type="button" className={ghostBtn} onClick={() => void fromTemplate()} disabled={busy || !templateId} data-testid="test-template-apply">Add its items</button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {adding && <CaseForm tests={tests} onCancel={() => setAdding(false)} onDone={v => { setAdding(false); onDone(v); }} />}
    </div>
  );
};

export const TaskTests: React.FC<{ taskId: string; taskType: AiStudioTaskType | null; version: number | null; onChanged?: () => void; readOnly?: boolean }> = ({ taskId, taskType, version, onChanged, readOnly }) => {
  const [tests, setTests] = useState<AiStudioTaskTests | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Open>(null);
  const [taskRun, setTaskRun] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  const load = useCallback(() => {
    let live = true;
    aiStudioApi.taskTests(taskId).then(
      x => { if (live) { setTests(isTests(x) ? (readOnly ? noActions(x) : x) : null); setError(''); } },
      err => { if (live) setError(errorMessage(err)); });
    return () => { live = false; };
  }, [taskId, readOnly]);
  // read again when the task changes (a move elsewhere in the window)
  useEffect(load, [load, version]);
  // 20270414001500: the evidence files (null on an older database: no files are offered); read again after every recorded result
  const [evidence, setEvidence] = useState<AiStudioTaskEvidence | null>(null);
  const loadEvidence = useCallback(() => {
    let live = true;
    aiStudioApi.testEvidence(taskId).then(x => { if (live) setEvidence(isEvidence(x) ? (readOnly ? noActions(x) : x) : null); }, () => { if (live) setEvidence(null); });
    return () => { live = false; };
  }, [taskId, readOnly]);
  const runCount = tests?.runCount ?? 0;
  useEffect(loadEvidence, [loadEvidence, version, runCount]);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!tests) return null;
  const done = (v: AiStudioTaskTests) => { setTests(v); setOpen(null); setTaskRun(false); onChanged?.(); };
  const required = requiredText(tests.summary);
  const taskRuns = tests.runs.filter(r => r.caseId === null);
  return (
    <EvidenceContext.Provider value={{ data: evidence, reload: loadEvidence }}>
    <section className="space-y-3 rounded-lg border border-slate-200 p-3" data-testid="task-tests" aria-label="Tests">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><FlaskConical className="h-3.5 w-3.5" aria-hidden /> Tests</h3>
        <p className="text-xs text-slate-500" data-testid="test-qa">{tests.qaPeople.length ? `QA reviewer: ${tests.qaPeople.map(p => p.name).join(', ')}` : 'No QA reviewer on this task'}</p>
      </div>
      <div>
        <p className="text-sm text-slate-700" data-testid="test-summary">{summaryText(tests.summary)}</p>
        {required && <p className={`text-xs ${tests.summary.requiredOpen ? 'text-amber-800' : 'text-emerald-800'}`} data-testid="test-required">{required}</p>}
        {tests.summary.failed > 0 && tests.open && <p className="text-xs text-rose-700">A failed test goes back to development: the person who decides the task's stages sends it back.</p>}
        {!tests.open && <p className="text-xs text-slate-500">This task is finished or cancelled: its tests are kept as they are.</p>}
      </div>
      {tests.canPlan && <PlanTools tests={tests} taskType={taskType} onDone={done} />}
      {tests.cases.length > 0 && (
        <ol className="space-y-2">{tests.cases.map(c => <CaseItem key={c.id} tests={tests} c={c} open={open} setOpen={setOpen} done={done} />)}</ol>
      )}
      {(tests.canRun || taskRuns.length > 0) && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-500">Runs of the whole task (a suite from a terminal)</p>
            {tests.canRun && !taskRun && <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => setTaskRun(true)} data-testid="test-record-task">Record a run</button>}
          </div>
          {taskRun && <RunForm tests={tests} testCase={null} onCancel={() => setTaskRun(false)} onDone={done} />}
          {taskRuns.length > 0 ? <ol className="space-y-1.5">{taskRuns.map(r => <RunItem key={r.id} r={r} />)}</ol> : !taskRun && <p className="text-xs text-slate-500">None recorded.</p>}
        </div>
      )}
      {tests.removedCases.length > 0 && (
        <div>
          <button type="button" className="text-xs font-semibold text-slate-600 hover:underline" onClick={() => setShowRemoved(s => !s)}>
            {showRemoved ? 'Hide the removed cases' : `Removed cases (${tests.removedCases.length})`}
          </button>
          {showRemoved && (
            <ul className="mt-1 space-y-1 text-xs text-slate-600" data-testid="test-removed">
              {tests.removedCases.map(c => (
                <li key={c.id}><span className="line-through">{c.title}</span> · removed by {c.removedByName ?? 'someone'} · {dateTimeText(c.removedAt)}{c.reason ? ` · ${c.reason}` : ''}</li>
              ))}
              {tests.runs.some(r => r.caseId && tests.removedCases.some(c => c.id === r.caseId)) && (
                <li>Their results stay below.</li>
              )}
            </ul>
          )}
          {showRemoved && (
            <ol className="mt-1 space-y-1.5">
              {tests.runs.filter(r => r.caseId && tests.removedCases.some(c => c.id === r.caseId)).map(r => <RunItem key={r.id} r={r} showCase />)}
            </ol>
          )}
        </div>
      )}
      {tests.runCount > tests.runs.length && <p className="text-xs text-slate-500">The latest {tests.runs.length} of {tests.runCount} results are shown.</p>}
    </section>
    </EvidenceContext.Provider>
  );
};
